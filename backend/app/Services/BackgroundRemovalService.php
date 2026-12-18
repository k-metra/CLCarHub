<?php

namespace App\Services;

use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

class BackgroundRemovalService
{
    public function processAndStore(UploadedFile $image, string $directory): string
    {
        $url = trim((string) config('services.background_removal.url'));
        abort_if($url === '', 503, 'Background removal is not configured. Disable the option or contact an administrator.');

        try {
            $response = Http::connectTimeout(5)
                ->timeout((int) config('services.background_removal.timeout', 120))
                ->attach('file', $image->get(), $image->getClientOriginalName())
                ->post($url, ['model' => config('services.background_removal.model', 'u2net')]);
        } catch (ConnectionException $exception) {
            Log::warning('Background removal service could not be reached', [
                'exception' => get_class($exception),
                'message' => $exception->getMessage(),
            ]);

            abort(503, 'Background removal is temporarily unavailable. Try again later or disable automatic background removal.');
        }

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
    }
}
