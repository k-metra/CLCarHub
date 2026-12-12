<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Booking;
use Illuminate\Http\Request;

class SecurityDepositController extends Controller
{
    public function outstanding(Request $request): array
    {
        $bookings = Booking::query()
            ->visibleToAdmin($request->boolean('include_archived'))
            ->where('status', Booking::COMPLETE)
            ->whereNull('security_deposit_returned_at')
            ->where(function ($query): void {
                $query
                    ->where(function ($cash): void {
                        $cash->where('security_deposit_type', 'cash')
                            ->where('deposit', '>', 0);
                    })
                    ->orWhere(function ($asset): void {
                        $asset->where('security_deposit_type', 'asset')
                            ->whereNotNull('security_deposit_asset')
                            ->where('security_deposit_asset', '!=', '');
                    });
            })
            ->with([
                'customer:id,name',
                'vehicle:id,name,brand,model',
                'vehicle.images',
            ])
            ->orderBy('pickup_at')
            ->orderBy('id')
            ->get([
                'id',
                'reference',
                'customer_id',
                'vehicle_id',
                'pickup_at',
                'return_at',
                'actual_return_at',
                'deposit',
                'security_deposit_type',
                'security_deposit_asset',
            ])
            ->map(fn (Booking $booking): array => [
                'id' => $booking->id,
                'reference' => $booking->reference,
                'pickup_at' => $booking->pickup_at,
                'return_at' => $booking->return_at,
                'actual_return_at' => $booking->actual_return_at,
                'deposit' => $booking->deposit,
                'security_deposit_type' => $booking->security_deposit_type,
                'security_deposit_asset' => $booking->security_deposit_asset,
                'customer' => $booking->customer
                    ? ['name' => $booking->customer->name]
                    : null,
                'vehicle' => $booking->vehicle
                    ? [
                        'brand' => $booking->vehicle->brand,
                        'model' => $booking->vehicle->model,
                        'images' => $booking->vehicle->images
                            ->map(fn ($image): array => ['url' => $image->url])
                            ->values(),
                    ]
                    : null,
            ])
            ->values();

        return ['data' => $bookings];
    }
}
