<?php

namespace App\Services;

use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Symfony\Component\HttpKernel\Exception\TooManyRequestsHttpException;

class BackgroundRemovalService
{
    private const LOCK_KEY = 'background-removal:inference';

    private const MAX_ATTEMPTS_PER_MINUTE = 3;

    private const RATE_LIMIT_DECAY_SECONDS = 60;

    public function processAndStore(UploadedFile $image, string $directory): string
    {
        $url = trim((string) config('services.background_removal.url'));
        abort_if($url === '', 503, 'Background removal is not configured. Disable the option or contact an administrator.');

        $timeout = max(1, (int) config('services.background_removal.timeout', 120));
        $lock = Cache::lock(self::LOCK_KEY, $timeout + 60);
        if (! $lock->get()) {
            throw new TooManyRequestsHttpException(
                1,
                'Background removal is busy. Wait a moment and try again.',
            );
        }

        try {
            $userId = Auth::id();
            abort_unless($userId !== null, 401, 'Authentication is required for background removal.');

            $rateLimitKey = 'background-removal:user:'.$userId;
            if (RateLimiter::tooManyAttempts($rateLimitKey, self::MAX_ATTEMPTS_PER_MINUTE)) {
                throw new TooManyRequestsHttpException(
                    max(1, RateLimiter::availableIn($rateLimitKey)),
                    'You have reached the background-removal limit. Try again after the cooldown.',
                );
            }
            RateLimiter::hit($rateLimitKey, self::RATE_LIMIT_DECAY_SECONDS);

            $response = Http::connectTimeout(5)
                ->timeout($timeout)
                ->attach('file', $image->get(), $image->getClientOriginalName())
                ->post($url, ['model' => config('services.background_removal.model', 'u2net')]);

            $pngSignature = "\x89PNG\r\n\x1a\n";
            $contents = $response->body();
            if (! $response->successful() || ! str_starts_with($contents, $pngSignature)) {
                Log::warning('Background removal failed', [
                    'status' => $response->status(),
                    'content_type' => $response->header('Content-Type'),
                ]);

                abort(502, 'Background removal failed. Disable the option or try a different image.');
            }

            $path = trim($directory, '/').'/'.Str::uuid().'.png';
            abort_unless(
                Storage::disk('public')->put($path, $contents),
                500,
                'The processed image could not be saved. Check storage permissions and disk configuration.',
            );

            return $path;
        } catch (ConnectionException $exception) {
            Log::warning('Background removal service could not be reached', [
                'exception' => get_class($exception),
                'message' => $exception->getMessage(),
            ]);

            abort(503, 'Background removal is temporarily unavailable. Try again later or disable automatic background removal.');
        } finally {
            $lock->release();
        }
    }
}
