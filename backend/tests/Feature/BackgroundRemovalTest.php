<?php

namespace Tests\Feature;

use App\Models\Addon;
use App\Models\User;
use App\Models\Vehicle;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class BackgroundRemovalTest extends TestCase
{
    use RefreshDatabase;

    private const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

    protected function setUp(): void
    {
        parent::setUp();

        Sanctum::actingAs(User::factory()->create(['role' => 'owner']));
        Storage::fake('public');
    }

    public function test_vehicle_image_uses_local_rembg_service_and_stores_png(): void
    {
        $vehicle = Vehicle::create([
            'brand' => 'Toyota',
            'model' => 'Corolla',
            'type' => 'sedan',
            'plate_number' => 'BG-100',
            'daily_rate' => 2000,
            'status' => 'available',
        ]);
        Http::fake([
            'http://127.0.0.1:7000/api/remove' => Http::response(
                base64_decode(self::PNG),
                200,
                ['Content-Type' => 'image/png'],
            ),
        ]);

        $this->post("/api/vehicles/{$vehicle->id}/image", [
            'image' => UploadedFile::fake()->createWithContent('vehicle.png', base64_decode(self::PNG)),
            'remove_background' => '1',
        ])->assertOk();

        Http::assertSent(fn ($request) => $request->url() === 'http://127.0.0.1:7000/api/remove'
            && str_contains($request->body(), 'name="model"')
            && str_contains($request->body(), 'u2net')
            && $request->hasFile('file'));
        $storedImage = $vehicle->fresh()->images()->firstOrFail();
        $this->assertStringEndsWith('.png', $storedImage->path);
        Storage::disk('public')->assertExists($storedImage->path);
    }

    public function test_addon_image_uses_local_rembg_service_and_stores_png(): void
    {
        Http::fake([
            'http://127.0.0.1:7000/api/remove' => Http::response(
                base64_decode(self::PNG),
                200,
                ['Content-Type' => 'image/png'],
            ),
        ]);

        $this->post('/api/addons', [
            'name' => 'Roof box',
            'description' => 'Extra luggage storage',
            'vehicle_types' => ['sedan'],
            'pricing_tiers' => [['from_day' => 1, 'to_day' => null, 'price' => 100, 'billing' => 'one_time']],
            'is_rental' => '0',
            'stock' => '5',
            'rental_quantity' => '',
            'status' => 'available',
            'image' => UploadedFile::fake()->createWithContent('addon.png', base64_decode(self::PNG)),
            'remove_background' => '1',
        ])->assertCreated();

        Http::assertSent(fn ($request) => $request->url() === 'http://127.0.0.1:7000/api/remove'
            && str_contains($request->body(), 'name="model"')
            && str_contains($request->body(), 'u2net')
            && $request->hasFile('file'));
        $addon = Addon::query()->firstOrFail();
        $this->assertStringEndsWith('.png', $addon->image_path);
        Storage::disk('public')->assertExists($addon->image_path);
    }

    public function test_background_removal_failure_returns_an_error_without_storing_vehicle_image(): void
    {
        $vehicle = Vehicle::create([
            'brand' => 'Toyota',
            'model' => 'Corolla',
            'type' => 'sedan',
            'plate_number' => 'BG-101',
            'daily_rate' => 2000,
            'status' => 'available',
        ]);
        Http::fake([
            'http://127.0.0.1:7000/api/remove' => Http::response('model failed', 500),
        ]);

        $this->post("/api/vehicles/{$vehicle->id}/image", [
            'image' => UploadedFile::fake()->createWithContent('vehicle.png', base64_decode(self::PNG)),
            'remove_background' => '1',
        ])->assertStatus(502)
            ->assertJsonPath('message', 'Background removal failed. Disable the option or try a different image.');

        $this->assertCount(0, $vehicle->fresh()->images);
        Storage::disk('public')->assertDirectoryEmpty('vehicles');
    }
}
