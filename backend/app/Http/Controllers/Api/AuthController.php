<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Validation\Rule;
use App\Support\AuditLogger;
use App\Models\HostActivationToken;
use App\Models\Customer;
use App\Services\CustomerDeduplicationService;

class AuthController extends Controller
{
    public function login(Request $request)
    {
        $data = $request->validate(['email' => ['required', 'email'], 'password' => ['required', 'string']]);
        $user = User::where('email', $data['email'])->first();
        abort_unless($user && $user->status === 'active' && Hash::check($data['password'], $user->password), 422, 'The provided credentials are incorrect.');
        abort_if(in_array($user->role, ['customer', 'host'], true) && ! $user->hasVerifiedEmail(), 403, 'Please verify your email address before signing in.');
        $firstLogin = $user->last_login_at === null;
        $user->update(['last_login_at' => now(), 'last_login_ip' => $request->ip()]);
        AuditLogger::record('account', 'login', "User logged in: {$user->name}", $user, null, $request);

        return ['user' => $user->load('customer')->setAttribute('facebook_connected', $user->hasFacebookAccount()), 'token' => $user->createToken($user->role.'-session')->plainTextToken, 'first_login' => $firstLogin];
    }

    public function activateHost(Request $request)
    {
        $data = $request->validate(['token' => ['required', 'string'], 'password' => ['required', 'confirmed', 'min:8']]);
        $activation = HostActivationToken::where('token_hash', hash('sha256', $data['token']))
            ->whereNull('used_at')
            ->where('expires_at', '>', now())
            ->firstOrFail();
        $user = $activation->user;
        abort_unless($user->role === 'host', 422, 'This host invitation is no longer valid.');
        $user->update(['password' => Hash::make($data['password']), 'email_verified_at' => $user->email_verified_at ?: now()]);
        $user->partner()->update(['host_access_status' => 'active', 'host_access_granted_at' => now(), 'host_access_revoked_at' => null]);
        $activation->update(['used_at' => now()]);

        return ['message' => 'Host account activated. You can now sign in.'];
    }

    public function register(Request $request, CustomerDeduplicationService $deduplication)
    {
        $data = $request->validate([
            'username' => ['required', 'string', 'min:3', 'max:50', 'alpha_dash', 'unique:users,username'],
            'email' => ['required', 'email', 'max:255'],
            'password' => ['required', 'confirmed', 'min:8'],
            'phone' => ['nullable', 'string', 'max:40'],
        ]);

        $user = DB::transaction(function () use ($data, $deduplication) {
            $email = strtolower(trim($data['email']));
            abort_if(User::whereRaw('lower(email) = ?', [$email])->exists(), 422, 'An account already exists for this email. Please sign in instead.');

            $user = User::create([
                'name' => $data['username'],
                'username' => $data['username'],
                'email' => $email,
                'password' => $data['password'],
                'role' => 'customer',
                'status' => 'active',
            ]);
            $profile = Customer::query()
                ->whereNull('user_id')
                ->whereNull('merged_into_customer_id')
                ->whereRaw('lower(email) = ?', [$email])
                ->lockForUpdate()
                ->first();
            if ($profile) {
                $profile->update([
                    'user_id' => $user->id,
                    'archived_at' => null,
                    'onboarding_completed_at' => null,
                    'account_linked_at' => now(),
                ]);
            } else {
                abort_if(
                    $deduplication->hasMergedRecordForEmail($email),
                    409,
                    'This email belongs to a merged customer profile. Contact staff to reconcile the account before registering.',
                );
                $user->customer()->create([
                    'name' => $data['username'],
                    'email' => $email,
                    'phone' => $data['phone'] ?? null,
                    'creation_source' => 'registration',
                    'account_linked_at' => now(),
                ]);
            }

            return $user;
        });

        AuditLogger::record('account', 'registered', "Account registered: {$user->name}", $user, null, $request);
        $user->sendEmailVerificationNotification();

        return response()->json(['message' => 'Registration successful. Please verify your email before signing in.'], 201);
    }

    public function logout(Request $request)
    {
        AuditLogger::record('account', 'logout', "User logged out: {$request->user()->name}", $request->user(), null, $request);
        $request->user()->currentAccessToken()?->delete();

        return response()->noContent();
    }

    public function user(Request $request)
    {
        $user = $request->user()->load('customer.attachments');
        return $user->setAttribute('facebook_connected', $user->hasFacebookAccount());
    }

    public function profile(Request $request)
    {
        return $request->user()->only(['id', 'name', 'first_name', 'middle_name', 'last_name', 'date_of_birth', 'username', 'email', 'phone', 'role', 'email_verified_at', 'phone_verified_at']);
    }

    public function sendPhoneVerification(Request $request, \App\Services\UserPhoneVerificationService $verification)
    {
        $user = $request->user();
        $data = $request->validate(['phone' => ['required', 'string', 'max:40']]);
        $phone = $verification->normalizePhone($data['phone']);
        abort_unless($phone, 422, 'Enter a valid Philippine mobile number.');
        abort_if($user->phone_verification_sent_at?->gt(now()->subSeconds(60)), 429, 'Please wait before requesting another verification code.');

        try {
            $verification->sendCode($user, $phone);
        } catch (\Illuminate\Http\Client\HttpClientException|\RuntimeException $exception) {
            report($exception);
            abort(502, 'Unable to send the verification code. Please try again.');
        }

        return ['phone' => $phone, 'message' => 'Verification code sent.'];
    }

    public function verifyPhone(Request $request, \App\Services\UserPhoneVerificationService $verification)
    {
        $data = $request->validate(['code' => ['required', 'digits:6']]);
        try {
            $verification->verifyCode($request->user(), $data['code']);
        } catch (\RuntimeException $exception) {
            abort(422, $exception->getMessage());
        }

        return ['phone_verified_at' => $request->user()->fresh()->phone_verified_at, 'message' => 'Phone number verified.'];
    }

    public function updateProfile(Request $request)
    {
        $user = $request->user();
        $data = $request->validate([
            'first_name' => ['required', 'string', 'max:100'],
            'middle_name' => ['nullable', 'string', 'max:100'],
            'last_name' => ['required', 'string', 'max:100'],
            'date_of_birth' => ['nullable', 'date'],
            'username' => ['required', 'string', 'min:3', 'max:50', 'alpha_dash', Rule::unique('users', 'username')->ignore($user->id)],
        ]);
        $data['name'] = trim(implode(' ', array_filter([$data['first_name'], $data['middle_name'] ?? null, $data['last_name']])));
        $user->update($data);
        if ($user->customer) {
            $user->customer->update([
                'name' => $data['name'],
                'first_name' => $data['first_name'],
                'middle_name' => $data['middle_name'] ?? null,
                'last_name' => $data['last_name'],
                'date_of_birth' => $data['date_of_birth'] ?? null,
            ]);
        }

        return $this->profile($request);
    }

    public function changePassword(Request $request)
    {
        $user = $request->user();
        abort_unless($user->hasVerifiedEmail(), 403, 'Verify your email address before changing your password.');
        $data = $request->validate([
            'current_password' => ['required', 'current_password'],
            'password' => ['required', 'confirmed', 'min:8'],
        ]);
        $user->update(['password' => Hash::make($data['password'])]);
        AuditLogger::record('account', 'password_changed', "Password changed: {$user->name}", $user, null, $request);

        return ['message' => 'Password changed successfully.'];
    }

    public function resendVerification(Request $request)
    {
        abort_if($request->user()->hasVerifiedEmail(), 422, 'Your email address is already verified.');
        $request->user()->sendEmailVerificationNotification();

        return ['message' => 'Verification email sent.'];
    }

    public function resendVerificationForEmail(Request $request)
    {
        $data = $request->validate(['email' => ['required', 'email']]);
        $user = User::where('email', $data['email'])->where('role', 'customer')->first();

        if ($user && ! $user->hasVerifiedEmail()) {
            $user->sendEmailVerificationNotification();
        }

        return ['message' => 'If an unverified customer account exists for that email, a verification email has been sent.'];
    }
}
