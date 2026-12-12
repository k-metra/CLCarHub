<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Booking;
use App\Models\Vehicle;
use Illuminate\Http\Request;

class RentalOperationsController extends Controller
{
    private const RECEIVABLE_STATUSES = [
        Booking::UPCOMING,
        Booking::ONGOING,
        Booking::COMPLETE,
    ];

    public function index(Request $request): array
    {
        Booking::synchronizeAutomaticStatuses();
        $now = now();
        $visibleBookings = Booking::query()->visibleToAdmin();

        $currentBookings = (clone $visibleBookings)
            ->whereIn('status', Booking::ACTIVE_STATUSES)
            ->where('pickup_at', '<=', $now)
            ->where('return_at', '>', $now)
            ->with($this->bookingSummaryRelations())
            ->orderBy('pickup_at')
            ->orderByDesc('id')
            ->get([
                'id',
                'reference',
                'customer_id',
                'vehicle_id',
                'pickup_at',
                'return_at',
                'status',
            ])
            ->map(fn (Booking $booking): array => $this->bookingSummary($booking))
            ->values();

        $operationsBookings = (clone $visibleBookings)
            ->whereIn('status', Booking::ACTIVE_STATUSES)
            ->when($request->filled('operations_date'), function ($query) use ($request): void {
                $date = $request->input('operations_date');
                $query->where(function ($query) use ($date): void {
                    $query->whereDate('pickup_at', $date)
                        ->orWhereDate('return_at', $date);
                });
            })
            ->with($this->bookingSummaryRelations())
            ->orderBy('pickup_at')
            ->orderByDesc('id')
            ->get([
                'id',
                'reference',
                'customer_id',
                'vehicle_id',
                'pickup_at',
                'return_at',
                'status',
            ])
            ->map(fn (Booking $booking): array => $this->bookingSummary($booking))
            ->values();

        $receivableQuery = (clone $visibleBookings)
            ->whereIn('status', self::RECEIVABLE_STATUSES)
            ->whereRaw(
                'bookings.total_amount > COALESCE((SELECT SUM(payments.amount) FROM payments WHERE payments.booking_id = bookings.id), 0)',
            );
        $receivableTotals = (clone $receivableQuery)
            ->selectRaw(
                'COALESCE(SUM(bookings.total_amount - COALESCE((SELECT SUM(payments.amount) FROM payments WHERE payments.booking_id = bookings.id), 0)), 0) as balance',
            )
            ->first();
        $receivables = (clone $receivableQuery)
            ->with([
                'customer:id,name',
                'vehicle:id,name,brand,model,plate_number',
                'payments:id,booking_id,amount',
            ])
            ->orderBy('pickup_at')
            ->orderByDesc('id')
            ->paginate(5)
            ->through(fn (Booking $booking): array => [
                'id' => $booking->id,
                'reference' => $booking->reference,
                'pickup_at' => $booking->pickup_at,
                'return_at' => $booking->return_at,
                'status' => $booking->status,
                'balance' => max(
                    0,
                    (float) $booking->total_amount - (float) $booking->payments->sum('amount'),
                ),
                'customer' => $booking->customer
                    ? ['name' => $booking->customer->name]
                    : null,
                'vehicle' => $booking->vehicle
                    ? [
                        'id' => $booking->vehicle->id,
                        'name' => $booking->vehicle->name,
                        'brand' => $booking->vehicle->brand,
                        'model' => $booking->vehicle->model,
                        'plate_number' => $booking->vehicle->plate_number,
                    ]
                    : null,
            ]);

        $vehicles = Vehicle::query()
            ->where('status', '!=', 'archived')
            ->latest()
            ->get(['id', 'name', 'brand', 'model', 'plate_number', 'status'])
            ->map(fn (Vehicle $vehicle): array => [
                'id' => $vehicle->id,
                'name' => $vehicle->name,
                'brand' => $vehicle->brand,
                'model' => $vehicle->model,
                'plate_number' => $vehicle->plate_number,
                'status' => $vehicle->status,
            ])
            ->values();

        return [
            'current_bookings' => $currentBookings,
            'operations_bookings' => $operationsBookings,
            'vehicles' => $vehicles,
            'receivables' => $receivables,
            'outstanding_total' => (float) $receivableTotals->balance,
        ];
    }

    private function bookingSummaryRelations(): array
    {
        return [
            'customer:id,name',
            'vehicle:id,name,brand,model,plate_number',
            'vehicle.images',
        ];
    }

    private function bookingSummary(Booking $booking): array
    {
        $vehicle = $booking->vehicle;

        return [
            'id' => $booking->id,
            'reference' => $booking->reference,
            'pickup_at' => $booking->pickup_at,
            'return_at' => $booking->return_at,
            'status' => $booking->status,
            'customer' => $booking->customer
                ? ['name' => $booking->customer->name]
                : null,
            'vehicle' => $vehicle
                ? [
                    'id' => $vehicle->id,
                    'name' => $vehicle->name,
                    'brand' => $vehicle->brand,
                    'model' => $vehicle->model,
                    'plate_number' => $vehicle->plate_number,
                    'images' => $vehicle->images
                        ->map(fn ($image): array => ['url' => $image->url])
                        ->values(),
                ]
                : null,
        ];
    }
}
