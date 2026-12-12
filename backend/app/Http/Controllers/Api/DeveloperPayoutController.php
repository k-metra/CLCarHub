<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Booking;
use Carbon\Carbon;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\Request;

class DeveloperPayoutController extends Controller
{
    private const RATE_PER_BOOKING = 60;

    public function index(Request $request): array
    {
        $validated = $request->validate([
            'from' => ['required', 'date_format:Y-m-d'],
            'to' => ['required', 'date_format:Y-m-d', 'after_or_equal:from'],
            'per_page' => ['sometimes', 'integer', 'min:1', 'max:100'],
            'page' => ['sometimes', 'integer', 'min:1'],
        ]);

        $from = Carbon::parse($validated['from'], config('app.timezone'))->startOfDay();
        $toExclusive = Carbon::parse($validated['to'], config('app.timezone'))
            ->addDay()
            ->startOfDay();
        $statuses = [
            Booking::PENDING,
            Booking::UPCOMING,
            Booking::FOR_HANDOVER,
            Booking::FOR_DELIVERY,
            Booking::ONGOING,
            Booking::FOR_COMPLETION,
            Booking::COMPLETE,
        ];

        $query = Booking::query()
            ->where('created_at', '>=', $from)
            ->where('created_at', '<', $toExclusive)
            ->whereIn('status', $statuses)
            ->where(function (Builder $origin): void {
                $origin
                    ->whereNull('created_by')
                    ->orWhereHas('creator', fn (Builder $creator) => $creator->where('role', 'customer'));
            });

        $summary = (clone $query)
            ->selectRaw(
                'COUNT(*) as eligible_count, SUM(CASE WHEN created_by IS NULL THEN 1 ELSE 0 END) as creator_missing_count',
            )
            ->first();

        $statusCounts = (clone $query)
            ->select('status')
            ->selectRaw('COUNT(*) as count')
            ->groupBy('status')
            ->pluck('count', 'status');

        $bookings = (clone $query)
            ->with([
                'customer:id,name',
                'vehicle:id,name,brand,model',
                'creator:id,name,role',
            ])
            ->orderByDesc('created_at')
            ->orderByDesc('id')
            ->paginate($validated['per_page'] ?? 20);

        $eligibleCount = (int) $summary->eligible_count;

        return [
            'from' => $validated['from'],
            'to' => $validated['to'],
            'rate_per_booking' => self::RATE_PER_BOOKING,
            'eligible_count' => $eligibleCount,
            'total_payable' => $eligibleCount * self::RATE_PER_BOOKING,
            'creator_missing_count' => (int) $summary->creator_missing_count,
            'status_counts' => collect($statuses)
                ->mapWithKeys(fn (string $status): array => [$status => (int) ($statusCounts[$status] ?? 0)])
                ->all(),
            'bookings' => $bookings,
        ];
    }
}
