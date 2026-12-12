<?php

namespace Tests\Feature;

use App\Models\Booking;
use App\Models\Customer;
use App\Models\User;
use App\Models\Vehicle;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class SecurityDepositTest extends TestCase
{
    use RefreshDatabase;

    public function test_bulk_return_includes_all_outstanding_deposits_across_booking_pages(): void
    {
        $owner = User::factory()->create(['role' => 'owner']);
        $customer = Customer::create([
            'name' => 'Test Customer',
            'phone' => '09170000000',
        ]);
        $vehicle = Vehicle::create([
            'brand' => 'Toyota',
            'model' => 'Vios',
            'type' => 'sedan',
            'plate_number' => 'DEP-001',
            'daily_rate' => 2000,
            'status' => 'available',
        ]);
        Sanctum::actingAs($owner);

        $eligibleIds = [];
        for ($index = 1; $index <= 21; $index++) {
            $eligibleIds[] = $this->createCompletedBooking(
                $customer,
                $vehicle,
                sprintf('CLCH-DEP-%06d', $index),
                ['security_deposit_type' => 'cash', 'deposit' => 500],
            )->id;
        }
        $eligibleIds[] = $this->createCompletedBooking(
            $customer,
            $vehicle,
            'CLCH-DEP-ASSET',
            [
                'security_deposit_type' => 'asset',
                'security_deposit_asset' => 'Passport',
                'deposit' => 0,
            ],
        )->id;
        $ineligible = $this->createCompletedBooking(
            $customer,
            $vehicle,
            'CLCH-DEP-ZERO',
            ['security_deposit_type' => 'cash', 'deposit' => 0],
        );

        $response = $this->getJson('/api/security-deposits/outstanding')
            ->assertOk()
            ->assertJsonCount(count($eligibleIds), 'data');
        $returnedIds = array_column($response->json('data'), 'id');

        $this->assertContains($eligibleIds[20], $returnedIds);
        $this->assertContains(end($eligibleIds), $returnedIds);
        $this->assertNotContains($ineligible->id, $returnedIds);

        $this->postJson('/api/bookings/security-deposits/return-all', [
            'booking_ids' => $returnedIds,
        ])->assertOk()->assertJson(['returned' => count($eligibleIds)]);

        $this->assertSame(
            count($eligibleIds),
            Booking::query()->whereIn('id', $eligibleIds)
                ->whereNotNull('security_deposit_returned_at')
                ->count(),
        );
        $this->assertNull($ineligible->fresh()->security_deposit_returned_at);
    }

    private function createCompletedBooking(
        Customer $customer,
        Vehicle $vehicle,
        string $reference,
        array $overrides,
    ): Booking {
        return Booking::create(array_merge([
            'reference' => $reference,
            'customer_id' => $customer->id,
            'vehicle_id' => $vehicle->id,
            'pickup_at' => '2026-01-01 10:00:00',
            'return_at' => '2026-01-02 10:00:00',
            'status' => Booking::COMPLETE,
            'payment_status' => 'unpaid',
            'rental_amount' => 2000,
            'total_amount' => 2000,
            'security_deposit_type' => 'cash',
            'deposit' => 0,
        ], $overrides));
    }
}
