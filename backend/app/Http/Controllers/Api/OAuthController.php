<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\SocialAccount;
use App\Models\User;
use App\Models\Customer;
use App\Support\AuditLogger;
use App\Services\CustomerDeduplicationService;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Laravel\Socialite\Facades\Socialite;
use Throwable;
use Illuminate\Database\QueryException;

class OAuthController extends Controller
{
    private const PROVIDERS = ['google', 'facebook'];

    public function redirect(Request $request, string $provider): RedirectResponse
    {
        $this->validateProvider($provider);
        abort_unless(config("services.{$provider}.client_id") && config("services.{$provider}.client_secret"), 503, ucfirst($provider).' login is not configured.');

        $state = $this->encodeState([
            'return_to' => $this->safeReturnPath($request->query('return_to')),
        ]);

        $driver = Socialite::driver($provider)
            ->scopes($provider === 'facebook' ? ['email', 'public_profile'] : ['openid', 'email', 'profile']);

        return $driver->with(['state' => $state])->redirect();
    }

    public function prepareLink(Request $request, string $provider): array
    {
        $this->validateProvider($provider);
        abort_unless(in_array($request->user()->role, ['owner', 'co_owner', 'it_management', 'staff'], true), 403, 'Only staff accounts can link social login.');
        abort_unless(config("services.{$provider}.client_id") && config("services.{$provider}.client_secret"), 503, ucfirst($provider).' login is not configured.');

        $token = Str::random(64);
        Cache::put('oauth-link:'.hash('sha256', $token), [
            'user_id' => $request->user()->id,
            'provider' => $provider,
        ], now()->addMinutes(10));

        $state = $this->encodeState([
            'link_token' => $token,
            'return_to' => '/profile',
        ]);
        $driver = Socialite::driver($provider)
            ->scopes($provider === 'facebook' ? ['email', 'public_profile'] : ['openid', 'email', 'profile']);
        if ($provider === 'facebook') {
            $driver->with(['auth_type' => 'reauthorize']);
        }

        return ['url' => $driver->stateless()->with(['state' => $state])->redirect()->getTargetUrl()];
    }

    public function callback(Request $request, string $provider, CustomerDeduplicationService $deduplication): RedirectResponse
    {
        $this->validateProvider($provider);
        $callbackCacheKey = $this->callbackCacheKey($request, $provider);
        if ($callbackCacheKey && ($replayUrl = Cache::get($callbackCacheKey))) {
            return redirect()->to($replayUrl);
        }
        $callbackAttempt = $this->claimCallbackAttempt($request, $provider);
        if ($callbackAttempt && $callbackAttempt['status'] === 'completed' && $callbackAttempt['redirect_url']) {
            return redirect()->to($callbackAttempt['redirect_url']);
        }
        $callbackLock = $callbackCacheKey ? Cache::lock($callbackCacheKey.':lock', 30) : null;
        $state = $this->decodeState($request->query('state'));
        $isLinkCallback = isset($state['link_token']);
        try {
            if ($callbackLock) {
                $callbackLock->block(10);
                if ($replayUrl = Cache::get($callbackCacheKey)) {
                    return redirect()->to($replayUrl);
                }
                if ($callbackAttempt && ! $callbackAttempt['owner']) {
                    $completedAttempt = $this->findCallbackAttempt($request, $provider);
                    if ($completedAttempt && $completedAttempt['status'] === 'completed' && $completedAttempt['redirect_url']) {
                        return redirect()->to($completedAttempt['redirect_url']);
                    }
                    return redirect()->to($this->frontendUrl().'/profile?oauth_error='.urlencode('This Facebook request was already being processed. Please start linking again.'));
                }
            }
            $profile = Socialite::driver($provider)->stateless()->user();
        if (isset($state['link_token'])) {
            $pending = Cache::pull('oauth-link:'.hash('sha256', (string) $state['link_token']));
            abort_unless(is_array($pending) && $pending['provider'] === $provider, 422, 'This social linking request has expired. Please try again.');
            $user = User::findOrFail((int) $pending['user_id']);
            abort_unless(in_array($user->role, ['owner', 'co_owner', 'it_management', 'staff'], true), 403, 'Only staff accounts can link social login.');
            $existing = SocialAccount::where('provider', $provider)->where('provider_user_id', $profile->getId())->first();
            abort_if($existing && $existing->user_id !== $user->id, 422, 'This social account is already linked to another account.');
            if ($profile->getEmail()) {
                abort_unless(strcasecmp((string) $profile->getEmail(), (string) $user->email) === 0, 422, 'The social account email must match your staff account email.');
            }
            SocialAccount::updateOrCreate(
                ['provider' => $provider, 'provider_user_id' => $profile->getId()],
                [
                    'user_id' => $user->id,
                    'provider_email' => $profile->getEmail(),
                    'provider_avatar_url' => $profile->getAvatar(),
                    'provider_profile_url' => $this->profileUrl($profile->getRaw()),
                ],
            );
            AuditLogger::record('account', 'social_account_linked', "Linked {$provider} login: {$user->name}", $user, null, $request);
            $redirectUrl = $this->frontendUrl().'/profile?oauth_linked='.urlencode($provider);
            $this->completeCallbackAttempt($callbackAttempt, $redirectUrl);
            $this->cacheCallbackRedirect($callbackCacheKey, $redirectUrl);
            return redirect()->to($redirectUrl);
        }
        $social = SocialAccount::where('provider', $provider)
            ->where('provider_user_id', $profile->getId())
            ->first();
        if ($social) {
            $user = $social->user;
            $firstLogin = $user->last_login_at === null;
            $user->update(['last_login_at' => now(), 'last_login_ip' => $request->ip()]);
            $code = Str::random(64);
            Cache::put('oauth-login:'.hash('sha256', $code), ['user_id' => $user->id, 'first_login' => $firstLogin], now()->addMinutes(2));
            $redirectUrl = $this->frontendUrl().'/admin/login?oauth_code='.urlencode($code);
            $this->completeCallbackAttempt($callbackAttempt, $redirectUrl);
            $this->cacheCallbackRedirect($callbackCacheKey, $redirectUrl);
            return redirect()->to($redirectUrl);
        }
        if (! $profile->getEmail()) {
                $pendingToken = Str::random(64);
                Cache::put('oauth-pending:'.hash('sha256', $pendingToken), [
                    'provider' => $provider,
                    'provider_user_id' => $profile->getId(),
                    'provider_name' => $profile->getName() ?: $profile->getNickname() ?: 'Facebook customer',
                    'provider_avatar_url' => $profile->getAvatar(),
                ], now()->addMinutes(15));
                $redirectUrl = $this->frontendUrl().'/facebook/complete?token='.urlencode($pendingToken);
                $this->completeCallbackAttempt($callbackAttempt, $redirectUrl);
                $this->cacheCallbackRedirect($callbackCacheKey, $redirectUrl);
                return redirect()->to($redirectUrl);
            }

            $raw = $profile->getRaw();
            $emailVerified = $provider === 'google'
                ? ($raw['email_verified'] ?? false) === true
                : true;
            abort_unless($emailVerified, 422, 'Verify your email address with '.$provider.' before using social login.');

            $user = DB::transaction(function () use ($profile, $provider, $request, $deduplication): User {
                $email = strtolower(trim((string) $profile->getEmail()));
                $user = User::whereRaw('lower(email) = ?', [$email])->first();
                if ($user && $user->role !== 'customer') {
                    $message = $user->role === 'host'
                        ? 'This email belongs to a host account. Use the host sign-in form.'
                        : 'This email belongs to a staff account. Use the staff sign-in form.';
                    abort(422, $message);
                }
                $unclaimedProfile = Customer::query()
                    ->whereNull('user_id')
                    ->whereNull('merged_into_customer_id')
                    ->whereRaw('lower(email) = ?', [$email])
                    ->lockForUpdate()
                    ->first();
                if (! $user) {
                    abort_if(
                        ! $unclaimedProfile && $deduplication->hasMergedRecordForEmail($email),
                        409,
                        'This email belongs to a merged customer profile. Contact staff to reconcile the account before signing in.',
                    );
                    $username = $this->uniqueUsername($profile->getNickname() ?: $profile->getName() ?: Str::before($profile->getEmail(), '@'));
                    $user = User::create([
                        'name' => $profile->getName() ?: $username,
                        'username' => $username,
                        'email' => $email,
                        'password' => Str::random(40),
                        'role' => 'customer',
                        'status' => 'active',
                        'email_verified_at' => now(),
                    ]);
                    if ($unclaimedProfile) {
                        $unclaimedProfile->update([
                            'user_id' => $user->id,
                            'archived_at' => null,
                            'onboarding_completed_at' => null,
                            'account_linked_at' => now(),
                        ]);
                    } else {
                        $user->customer()->create([
                            'name' => $user->name,
                            'email' => $user->email,
                            'creation_source' => 'oauth',
                            'account_linked_at' => now(),
                        ]);
                    }
                }
                if ($user->role === 'customer' && ! $user->customer()->exists()) {
                    abort_if(
                        $deduplication->hasMergedRecordForEmail($email),
                        409,
                        'This email belongs to a merged customer profile. Contact staff to reconcile the account before signing in.',
                    );
                    $user->customer()->create([
                        'name' => $user->name,
                        'email' => $user->email,
                        'creation_source' => 'oauth',
                        'account_linked_at' => now(),
                    ]);
                }

                SocialAccount::create([
                    'user_id' => $user->id,
                    'provider' => $provider,
                    'provider_user_id' => $profile->getId(),
                    'provider_email' => $profile->getEmail(),
                    'provider_avatar_url' => $profile->getAvatar(),
                    'provider_profile_url' => $this->profileUrl($profile->getRaw()),
                ]);

                return $user;
            });

            $firstLogin = $user->last_login_at === null;
            $user->update(['last_login_at' => now(), 'last_login_ip' => $request->ip()]);
            AuditLogger::record('account', 'login', "User logged in with {$provider}: {$user->name}", $user, null, $request);
            $code = Str::random(64);
            Cache::put('oauth-login:'.hash('sha256', $code), ['user_id' => $user->id, 'first_login' => $firstLogin], now()->addMinutes(2));

            $returnTo = $this->safeReturnPath($state['return_to'] ?? null);

            $redirectUrl = $this->frontendUrl().'/admin/login?oauth_code='.urlencode($code).'&return_to='.urlencode($returnTo);
            $this->completeCallbackAttempt($callbackAttempt, $redirectUrl);
            $this->cacheCallbackRedirect($callbackCacheKey, $redirectUrl);
            return redirect()->to($redirectUrl);
        } catch (Throwable $exception) {
            report($exception);

            $message = $exception->getMessage() ?: 'The social login provider could not complete the sign-in request.';

            $errorPath = $isLinkCallback ? '/profile' : '/admin/login';
            return redirect()->to($this->frontendUrl().$errorPath.'?oauth_error='.urlencode($message));
        } finally {
            if ($callbackLock) {
                $callbackLock->release();
            }
        }

    }

    public function linkedAccounts(Request $request)
    {
        abort_unless(in_array($request->user()->role, ['owner', 'co_owner', 'it_management', 'staff'], true), 403);

        return $request->user()->socialAccounts()->get(['id', 'provider', 'provider_email', 'created_at']);
    }

    public function unlink(Request $request, int $socialAccount)
    {
        abort_unless(in_array($request->user()->role, ['owner', 'co_owner', 'it_management', 'staff'], true), 403);
        $account = $request->user()->socialAccounts()->findOrFail($socialAccount);
        $account->delete();
        AuditLogger::record('account', 'social_account_unlinked', "Unlinked {$account->provider} login: {$request->user()->name}", $request->user(), null, $request);

        return ['message' => 'Social account unlinked.'];
    }

    public function exchange(Request $request)
    {
        $data = $request->validate(['code' => ['required', 'string', 'size:64']]);
        $payload = Cache::pull('oauth-login:'.hash('sha256', $data['code']));
        abort_unless(is_array($payload) && isset($payload['user_id']), 422, 'This social login has expired. Please try again.');

        $user = User::findOrFail($payload['user_id']);
        abort_unless($user->status === 'active', 403, 'This account is not active.');

        return ['user' => $user->load('customer')->setAttribute('facebook_connected', $user->hasFacebookAccount()), 'token' => $user->createToken($user->role.'-session')->plainTextToken, 'first_login' => (bool) ($payload['first_login'] ?? false)];
    }

    public function sendPendingPhone(Request $request)
    {
        $data = $request->validate(['token' => ['required', 'string', 'size:64'], 'phone' => ['required', 'string', 'max:40']]);
        $key = 'oauth-pending:'.hash('sha256', $data['token']);
        $pending = Cache::get($key);
        abort_unless(is_array($pending), 422, 'This Facebook sign-in has expired. Please start again.');
        $phone = app(\App\Services\CustomerPhoneVerificationService::class)->normalizePhone($data['phone']);
        abort_unless($phone, 422, 'Enter a valid Philippine mobile number.');
        $sms = app(\App\Services\IprogSmsService::class);
        abort_unless($sms->configured(), 502, 'SMS verification is not configured.');
        $code = (string) random_int(100000, 999999);
        $sms->send([$phone], "CL CarHub: Your Facebook sign-in code is {$code}. It expires in 10 minutes. Do not share this code.");
        Cache::put($key, [
            ...$pending,
            'phone' => $phone,
            'phone_code_hash' => Hash::make($code),
            'phone_code_expires_at' => now()->addMinutes(10)->toIso8601String(),
        ], now()->addMinutes(15));
        return ['phone' => $phone, 'message' => 'Verification code sent.'];
    }

    public function completePending(Request $request)
    {
        $data = $request->validate(['token' => ['required', 'string', 'size:64'], 'code' => ['required', 'digits:6']]);
        $key = 'oauth-pending:'.hash('sha256', $data['token']);
        $pending = Cache::pull($key);
        abort_unless(
            is_array($pending)
            && isset($pending['phone'], $pending['phone_code_hash'], $pending['phone_code_expires_at'])
            && is_string($pending['phone'])
            && is_string($pending['phone_code_hash'])
            && is_string($pending['phone_code_expires_at']),
            422,
            'Request a new verification code first.',
        );
        try {
            $codeExpired = now()->greaterThan(\Illuminate\Support\Carbon::parse($pending['phone_code_expires_at']));
        } catch (\Throwable) {
            $codeExpired = true;
        }
        abort_if($codeExpired || ! Hash::check($data['code'], $pending['phone_code_hash']), 422, 'The verification code is invalid or expired.');
        $user = DB::transaction(function () use ($pending): User {
            $social = SocialAccount::where('provider', $pending['provider'])->where('provider_user_id', $pending['provider_user_id'])->first();
            if ($social) return $social->user;
            $user = User::create(['name' => $pending['provider_name'], 'username' => $this->uniqueUsername($pending['provider_name']), 'email' => null, 'password' => Str::random(40), 'role' => 'customer', 'status' => 'active', 'email_verified_at' => now(), 'phone' => $pending['phone']]);
            $user->customer()->create([
                'name' => $pending['provider_name'],
                'phone' => $pending['phone'],
                'phone_verified_at' => now(),
                'creation_source' => 'oauth',
                'account_linked_at' => now(),
            ]);
            SocialAccount::create([
                'user_id' => $user->id,
                'provider' => $pending['provider'],
                'provider_user_id' => $pending['provider_user_id'],
                'provider_email' => null,
                'provider_avatar_url' => $pending['provider_avatar_url'],
                'provider_profile_url' => $this->profileUrl([]),
            ]);
            return $user;
        });
        $firstLogin = $user->last_login_at === null;
        $user->update(['last_login_at' => now(), 'last_login_ip' => $request->ip()]);
        return ['user' => $user->load('customer')->setAttribute('facebook_connected', $user->hasFacebookAccount()), 'token' => $user->createToken('customer-session')->plainTextToken, 'first_login' => $firstLogin];
    }

    private function validateProvider(string $provider): void
    {
        abort_unless(in_array($provider, self::PROVIDERS, true), 404);
    }

    private function profileUrl(array $raw): ?string
    {
        if (isset($raw['link']) && is_string($raw['link']) && filter_var($raw['link'], FILTER_VALIDATE_URL)) {
            return $raw['link'];
        }

        return null;
    }

    private function callbackCacheKey(Request $request, string $provider): ?string
    {
        $code = $request->query('code');
        if (! is_string($code) || $code === '') {
            return null;
        }

        return 'oauth-callback:'.hash('sha256', $provider.':'.$code);
    }

    /**
     * @return array{id: int, status: string, redirect_url: string|null, owner: bool}|null
     */
    private function claimCallbackAttempt(Request $request, string $provider): ?array
    {
        $code = $request->query('code');
        if (! is_string($code) || $code === '') {
            return null;
        }

        $attributes = [
            'provider' => $provider,
            'code_hash' => hash('sha256', $code),
        ];
        try {
            $inserted = DB::table('oauth_callback_attempts')->insertOrIgnore([
                ...$attributes,
                'status' => 'processing',
                'expires_at' => now()->addMinutes(10),
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        } catch (QueryException $exception) {
            report($exception);
            return null;
        }

        $attempt = DB::table('oauth_callback_attempts')->where($attributes)->first();
        return $attempt ? [
            'id' => (int) $attempt->id,
            'status' => (string) $attempt->status,
            'redirect_url' => $attempt->redirect_url ? (string) $attempt->redirect_url : null,
            'owner' => $inserted === 1,
        ] : null;
    }

    /**
     * @return array{id: int, status: string, redirect_url: string|null}|null
     */
    private function findCallbackAttempt(Request $request, string $provider): ?array
    {
        $code = $request->query('code');
        if (! is_string($code) || $code === '') {
            return null;
        }

        $attempt = DB::table('oauth_callback_attempts')
            ->where('provider', $provider)
            ->where('code_hash', hash('sha256', $code))
            ->first();

        return $attempt ? [
            'id' => (int) $attempt->id,
            'status' => (string) $attempt->status,
            'redirect_url' => $attempt->redirect_url ? (string) $attempt->redirect_url : null,
        ] : null;
    }

    /**
     * @param array{id: int, status: string, redirect_url: string|null, owner: bool}|null $attempt
     */
    private function completeCallbackAttempt(?array $attempt, string $redirectUrl): void
    {
        if ($attempt) {
            DB::table('oauth_callback_attempts')
                ->where('id', $attempt['id'])
                ->update(['status' => 'completed', 'redirect_url' => $redirectUrl, 'updated_at' => now()]);
        }
    }

    private function cacheCallbackRedirect(?string $key, string $redirectUrl): void
    {
        if ($key) {
            Cache::put($key, $redirectUrl, now()->addMinutes(10));
        }
    }

    private function frontendUrl(): string
    {
        return rtrim(trim(explode(',', (string) config('app.frontend_url', 'http://localhost:5173'))[0]), '/');
    }

    private function safeReturnPath(?string $path): string
    {
        return is_string($path) && Str::startsWith($path, '/') && ! Str::startsWith($path, '//')
            ? $path
            : '/';
    }

    /**
     * @return array<string, mixed>
     */
    private function decodeState(mixed $state): array
    {
        if (! is_string($state) || $state === '') {
            return [];
        }

        $base64 = strtr($state, '-_', '+/');
        $decoded = base64_decode($base64.str_repeat('=', (4 - strlen($base64) % 4) % 4), true);
        if ($decoded === false) {
            return [];
        }

        $parts = explode('.', $decoded, 2);
        if (count($parts) !== 2 || ! hash_equals(hash_hmac('sha256', $parts[0], config('app.key')), $parts[1])) {
            return [];
        }

        $payload = json_decode($parts[0], true);

        return is_array($payload) ? $payload : [];
    }

    /**
     * @param array<string, mixed> $payload
     */
    private function encodeState(array $payload): string
    {
        $json = json_encode($payload, JSON_THROW_ON_ERROR);
        $signed = $json.'.'.hash_hmac('sha256', $json, config('app.key'));

        return rtrim(strtr(base64_encode($signed), '+/', '-_'), '=');
    }

    private function uniqueUsername(string $value): string
    {
        $base = Str::of($value)->lower()->replaceMatches('/[^a-z0-9_-]+/', '-')->trim('-')->substr(0, 42)->toString() ?: 'customer';
        $username = $base;
        $counter = 2;
        while (User::where('username', $username)->exists()) {
            $username = $base.'-'.$counter++;
        }

        return $username;
    }
}
