<?php

namespace Tests\Feature;

use App\Models\Booking;
use App\Models\Customer;
use App\Models\User;
use App\Models\Vehicle;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class DeveloperPayoutTest extends TestCase
{
    use RefreshDatabase;

    public function test_payout_counts_customer_bookings_and_paginates_contributing_details(): void
    {
        $owner = User::factory()->create(['role' => 'owner']);
        $customerCreator = User::factory()->create(['role' => 'customer']);
        $staffCreator = User::factory()->create(['role' => 'staff']);
        $customer = Customer::create([
            'name' => 'Payout Customer',
            'phone' => '09170000000',
        ]);
        $vehicle = Vehicle::create([
            'brand' => 'Toyota',
            'model' => 'Vios',
            'type' => 'sedan',
            'plate_number' => 'PAY-001',
            'daily_rate' => 2000,
            'status' => 'available',
        ]);

        $statuses = [
            Booking::PENDING,
            Booking::UPCOMING,
            Booking::FOR_HANDOVER,
            Booking::FOR_DELIVERY,
            Booking::ONGOING,
            Booking::FOR_COMPLETION,
            Booking::COMPLETE,
        ];

        foreach ($statuses as $index => $status) {
            $this->createBooking(
                $customer,
                $vehicle,
                sprintf('CLCH-PAY-%03d', $index + 1),
                $status,
                $index === 0 ? null : $customerCreator->id,
                sprintf('2026-12-%02d 12:00:00', $index + 1),
            );
        }

        $this->createBooking(
            $customer,
            $vehicle,
            'CLCH-PAY-LAST-DAY',
            Booking::COMPLETE,
            $customerCreator->id,
            '2026-12-31 23:59:59',
        );
        $this->createBooking($customer, $vehicle, 'CLCH-PAY-STAFF', Booking::COMPLETE, $staffCreator->id, '2026-12-20 12:00:00');
        $this->createBooking($customer, $vehicle, 'CLCH-PAY-REJECTED', Booking::REJECTED, $customerCreator->id, '2026-12-20 12:00:00');
        $this->createBooking($customer, $vehicle, 'CLCH-PAY-CANCELLED', Booking::CANCELLED, $customerCreator->id, '2026-12-20 12:00:00');
        $this->createBooking($customer, $vehicle, 'CLCH-PAY-OUTSIDE', Booking::COMPLETE, $customerCreator->id, '2026-11-30 23:59:59');
        $this->createBooking($customer, $vehicle, 'CLCH-PAY-AFTER', Booking::COMPLETE, $customerCreator->id, '2027-01-01 00:00:00');

        Sanctum::actingAs($owner);
        $this->getJson('/api/developer-payouts?from=2026-12-01&to=2026-12-31&per_page=3&page=2')
            ->assertOk()
            ->assertJsonPath('rate_per_booking', 60)
            ->assertJsonPath('eligible_count', 8)
            ->assertJsonPath('total_payable', 480)
            ->assertJsonPath('creator_missing_count', 1)
            ->assertJsonPath('status_counts.pending', 1)
            ->assertJsonPath('status_counts.upcoming', 1)
            ->assertJsonPath('status_counts.for_handover', 1)
            ->assertJsonPath('status_counts.for_delivery', 1)
            ->assertJsonPath('status_counts.ongoing', 1)
            ->assertJsonPath('status_counts.for_completion', 1)
            ->assertJsonPath('status_counts.complete', 2)
            ->assertJsonPath('bookings.total', 8)
            ->assertJsonPath('bookings.current_page', 2)
            ->assertJsonCount(3, 'bookings.data');
    }

    public function test_only_admin_and_staff_roles_can_view_payouts_and_dates_are_validated(): void
    {
        $customer = User::factory()->create(['role' => 'customer']);
        $staff = User::factory()->create(['role' => 'staff']);

        Sanctum::actingAs($customer);
        $this->getJson('/api/developer-payouts?from=2026-12-01&to=2026-12-31')
            ->assertForbidden();

        Sanctum::actingAs($staff);
        $this->getJson('/api/developer-payouts?from=2026-12-31&to=2026-12-01')
            ->assertUnprocessable();
    }

    private function createBooking(
        Customer $customer,
        Vehicle $vehicle,
        string $reference,
        string $status,
        ?int $creatorId,
        string $createdAt,
    ): Booking {
        return Booking::create([
            'reference' => $reference,
            'customer_id' => $customer->id,
            'vehicle_id' => $vehicle->id,
            'pickup_at' => '2026-12-25 10:00:00',
            'return_at' => '2026-12-26 10:00:00',
            'status' => $status,
            'payment_status' => 'unpaid',
            'rental_amount' => 2000,
            'total_amount' => 2000,
            'created_by' => $creatorId,
            'created_at' => $createdAt,
        ]);
    }
}
