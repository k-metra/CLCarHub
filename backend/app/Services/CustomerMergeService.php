<?php

namespace App\Services;

use App\Models\Customer;
use App\Models\CustomerMerge;
use App\Models\User;
use App\Support\AuditLogger;
use Illuminate\Database\Eloquent\Collection as EloquentCollection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class CustomerMergeService
{
    private const PROFILE_FIELDS = [
        'first_name',
        'middle_name',
        'last_name',
        'email',
        'phone',
        'address',
        'date_of_birth',
        'license_number',
        'license_expiry',
        'identification_information',
        'notes',
        'referral_source',
        'social_profile_url',
    ];

    public function preview(Customer $first, Customer $second, CustomerDeduplicationService $deduplication): array
    {
        $conflicts = [];
        $fields = self::PROFILE_FIELDS;
        if (
            ! $first->first_name && ! $first->middle_name && ! $first->last_name
            && ! $second->first_name && ! $second->middle_name && ! $second->last_name
        ) {
            $fields[] = 'name';
        }

        foreach ($fields as $field) {
            $left = $first->{$field};
            $right = $second->{$field};
            if (blank($left) || blank($right) || $this->comparisonValue($field, $left, $deduplication) === $this->comparisonValue($field, $right, $deduplication)) {
                continue;
            }
            $conflicts[] = [
                'field' => $field,
                'label' => str_replace('_', ' ', ucfirst($field)),
                'first_value' => $left,
                'second_value' => $right,
            ];
        }

        $blockers = [];
        if ($first->user_id && $second->user_id && $first->user_id !== $second->user_id) {
            $blockers[] = 'These records are linked to different login accounts. Reconcile the accounts before merging.';
        }
        $duplicateMilestones = $first->loyaltyRewards()
            ->whereIn('milestone_booking_count', $second->loyaltyRewards()->select('milestone_booking_count'))
            ->pluck('milestone_booking_count')
            ->unique()
            ->values()
            ->all();
        if ($duplicateMilestones !== []) {
            $blockers[] = 'Both records have loyalty rewards for the same milestone: '.implode(', ', $duplicateMilestones).'. Resolve these rewards before merging.';
        }

        return ['conflicts' => $conflicts, 'blockers' => $blockers];
    }

    public function merge(int $canonicalId, int $duplicateId, array $fieldChoices, User $actor, CustomerDeduplicationService $deduplication): CustomerMerge
    {
        if ($canonicalId === $duplicateId) {
            throw ValidationException::withMessages(['duplicate_customer_id' => 'Choose two different customer records.']);
        }

        return DB::transaction(function () use ($canonicalId, $duplicateId, $fieldChoices, $actor, $deduplication): CustomerMerge {
            /** @var EloquentCollection<int, Customer> $customers */
            $customers = Customer::query()
                ->whereIn('id', [$canonicalId, $duplicateId])
                ->orderBy('id')
                ->lockForUpdate()
                ->get()
                ->keyBy('id');
            $canonical = $customers->get($canonicalId);
            $duplicate = $customers->get($duplicateId);
            abort_unless($canonical && $duplicate, 404, 'One of the customer records no longer exists.');
            abort_if($canonical->merged_into_customer_id || $duplicate->merged_into_customer_id, 422, 'A merged record cannot be merged again.');

            $preview = $this->preview($canonical, $duplicate, $deduplication);
            if ($preview['blockers'] !== []) {
                throw ValidationException::withMessages(['merge' => $preview['blockers']]);
            }

            $choices = [];
            foreach ($preview['conflicts'] as $conflict) {
                $field = $conflict['field'];
                $choice = $fieldChoices[$field] ?? null;
                if (! in_array($choice, ['canonical', 'duplicate'], true)) {
                    throw ValidationException::withMessages([
                        "field_choices.{$field}" => "Choose which record's {$conflict['label']} to keep.",
                    ]);
                }
                $choices[$field] = $choice;
            }

            $originalCanonical = $this->snapshot($canonical);
            $originalDuplicate = $this->snapshot($duplicate);
            $values = $this->mergedProfileValues($canonical, $duplicate, $choices, $preview['conflicts']);
            if (blank($canonical->archived_at) || blank($duplicate->archived_at)) {
                $values['archived_at'] = null;
            }
            if (! $canonical->user_id && $duplicate->user_id) {
                $values['user_id'] = $duplicate->user_id;
            }

            $movedRecords = $this->moveRelatedRecords($canonical, $duplicate);
            $canonical->forceFill($values)->save();
            $duplicate->forceFill([
                'user_id' => null,
                'archived_at' => now(),
                'merged_into_customer_id' => $canonical->id,
                'merged_at' => now(),
            ])->save();
            $this->clearDismissal($canonical->id, $duplicate->id);

            $merge = CustomerMerge::create([
                'canonical_customer_id' => $canonical->id,
                'duplicate_customer_id' => $duplicate->id,
                'performed_by' => $actor->id,
                'original_canonical' => $originalCanonical,
                'original_duplicate' => $originalDuplicate,
                'applied_canonical' => $this->snapshot($canonical->fresh()),
                'field_decisions' => $choices,
                'moved_records' => $movedRecords,
            ]);
            AuditLogger::record(
                'account',
                'customer_merged',
                "Merged customer #{$duplicate->id} into customer #{$canonical->id}",
                $canonical,
                ['merge_id' => $merge->id, 'duplicate_customer_id' => $duplicate->id, 'field_decisions' => $choices],
            );

            return $merge->load(['canonicalCustomer', 'duplicateCustomer', 'performer']);
        });
    }

    public function undo(CustomerMerge $merge, User $actor): CustomerMerge
    {
        return DB::transaction(function () use ($merge, $actor): CustomerMerge {
            $merge = CustomerMerge::query()->whereKey($merge->id)->lockForUpdate()->firstOrFail();
            abort_if($merge->undone_at, 422, 'This customer merge has already been undone.');

            $customers = Customer::query()
                ->whereIn('id', [$merge->canonical_customer_id, $merge->duplicate_customer_id])
                ->orderBy('id')
                ->lockForUpdate()
                ->get()
                ->keyBy('id');
            $canonical = $customers->get($merge->canonical_customer_id);
            $duplicate = $customers->get($merge->duplicate_customer_id);
            abort_unless($canonical && $duplicate, 404, 'A customer record for this merge no longer exists.');
            abort_unless(
                (int) $duplicate->merged_into_customer_id === (int) $canonical->id,
                409,
                'The customer records no longer reflect this merge. Review them manually.',
            );

            foreach ($merge->applied_canonical ?? [] as $field => $expected) {
                if ((string) $canonical->getAttribute($field) !== (string) $expected) {
                    abort(409, 'The canonical customer has changed since the merge. Automatic undo is unsafe; review the merge history and recover manually.');
                }
            }

            $this->assertRecordsStillOnCanonical($merge->moved_records ?? [], $canonical->id);
            $this->restoreRelatedRecords($merge->moved_records ?? [], $canonical, $duplicate);
            $canonical->forceFill($merge->original_canonical ?? [])->save();
            $duplicate->forceFill($merge->original_duplicate ?? [])->save();
            $merge->update(['undone_at' => now(), 'undone_by' => $actor->id]);
            AuditLogger::record(
                'account',
                'customer_merge_undone',
                "Undid merge #{$merge->id}: customer #{$duplicate->id} restored from customer #{$canonical->id}",
                $canonical,
                ['merge_id' => $merge->id, 'duplicate_customer_id' => $duplicate->id],
            );

            return $merge->fresh()->load(['canonicalCustomer', 'duplicateCustomer', 'performer']);
        });
    }

    private function mergedProfileValues(Customer $canonical, Customer $duplicate, array $choices, array $conflicts): array
    {
        $conflictFields = array_column($conflicts, 'field');
        $values = [];
        foreach (self::PROFILE_FIELDS as $field) {
            $current = $canonical->{$field};
            $other = $duplicate->{$field};
            if (in_array($field, $conflictFields, true) && ($choices[$field] ?? 'canonical') === 'duplicate') {
                $values[$field] = $other;
            } elseif (blank($current) && filled($other)) {
                $values[$field] = $other;
            }
        }

        $parts = array_filter([
            $values['first_name'] ?? $canonical->first_name,
            $values['middle_name'] ?? $canonical->middle_name,
            $values['last_name'] ?? $canonical->last_name,
        ], fn ($part) => filled(trim((string) $part)));
        if ($parts !== []) {
            $values['name'] = implode(' ', $parts);
        } elseif (in_array('name', $conflictFields, true) && ($choices['name'] ?? 'canonical') === 'duplicate') {
            $values['name'] = $duplicate->name;
        } elseif (blank($canonical->name) && filled($duplicate->name)) {
            $values['name'] = $duplicate->name;
        }

        return $values;
    }

    private function snapshot(Customer $customer): array
    {
        return array_intersect_key(
            $customer->getAttributes(),
            array_flip(['user_id', 'name', ...self::PROFILE_FIELDS, 'archived_at', 'merged_into_customer_id', 'merged_at']),
        );
    }

    private function comparisonValue(string $field, mixed $value, CustomerDeduplicationService $deduplication): string
    {
        if ($field === 'email') {
            return mb_strtolower(trim((string) $value));
        }
        if ($field === 'phone') {
            return $deduplication->normalizeDuplicatePhone((string) $value);
        }

        return trim((string) $value);
    }

    private function moveRelatedRecords(Customer $canonical, Customer $duplicate): array
    {
        $moved = [];
        foreach ([
            'bookings' => 'bookings',
            'appointments' => 'appointments',
            'attachments' => 'customer_attachments',
            'loyalty_rewards' => 'customer_loyalty_rewards',
            'discount_redemptions' => 'discount_code_redemptions',
        ] as $key => $table) {
            $ids = DB::table($table)->where('customer_id', $duplicate->id)->pluck('id')->all();
            DB::table($table)->whereIn('id', $ids)->update(['customer_id' => $canonical->id]);
            $moved[$key] = $ids;
        }

        $assignments = DB::table('discount_code_customers')
            ->where('customer_id', $duplicate->id)
            ->get(['discount_code_id']);
        $moved['discount_assignments'] = [];
        foreach ($assignments as $assignment) {
            $alreadyAssigned = DB::table('discount_code_customers')
                ->where('discount_code_id', $assignment->discount_code_id)
                ->where('customer_id', $canonical->id)
                ->exists();
            if (! $alreadyAssigned) {
                DB::table('discount_code_customers')->insert([
                    'discount_code_id' => $assignment->discount_code_id,
                    'customer_id' => $canonical->id,
                ]);
            }
            DB::table('discount_code_customers')
                ->where('discount_code_id', $assignment->discount_code_id)
                ->where('customer_id', $duplicate->id)
                ->delete();
            $moved['discount_assignments'][] = [
                'discount_code_id' => $assignment->discount_code_id,
                'canonical_already_assigned' => $alreadyAssigned,
            ];
        }

        return $moved;
    }

    private function assertRecordsStillOnCanonical(array $movedRecords, int $canonicalId): void
    {
        foreach ([
            'bookings' => 'bookings',
            'appointments' => 'appointments',
            'attachments' => 'customer_attachments',
            'loyalty_rewards' => 'customer_loyalty_rewards',
            'discount_redemptions' => 'discount_code_redemptions',
        ] as $key => $table) {
            $ids = $movedRecords[$key] ?? [];
            if ($ids !== [] && DB::table($table)->whereIn('id', $ids)->where('customer_id', '<>', $canonicalId)->exists()) {
                abort(409, 'A related record has changed customers since the merge. Automatic undo is unsafe.');
            }
        }
        foreach ($movedRecords['discount_assignments'] ?? [] as $assignment) {
            if (! $assignment['canonical_already_assigned'] && ! DB::table('discount_code_customers')
                ->where('discount_code_id', $assignment['discount_code_id'])
                ->where('customer_id', $canonicalId)
                ->exists()) {
                abort(409, 'A discount-code assignment has changed since the merge. Automatic undo is unsafe.');
            }
        }
    }

    private function restoreRelatedRecords(array $movedRecords, Customer $canonical, Customer $duplicate): void
    {
        foreach ([
            'bookings' => 'bookings',
            'appointments' => 'appointments',
            'attachments' => 'customer_attachments',
            'loyalty_rewards' => 'customer_loyalty_rewards',
            'discount_redemptions' => 'discount_code_redemptions',
        ] as $key => $table) {
            DB::table($table)->whereIn('id', $movedRecords[$key] ?? [])->update(['customer_id' => $duplicate->id]);
        }
        foreach ($movedRecords['discount_assignments'] ?? [] as $assignment) {
            if (! $assignment['canonical_already_assigned']) {
                DB::table('discount_code_customers')
                    ->where('discount_code_id', $assignment['discount_code_id'])
                    ->where('customer_id', $canonical->id)
                    ->delete();
            }
            DB::table('discount_code_customers')->insertOrIgnore([
                'discount_code_id' => $assignment['discount_code_id'],
                'customer_id' => $duplicate->id,
            ]);
        }
    }

    private function clearDismissal(int $firstId, int $secondId): void
    {
        DB::table('customer_duplicate_reviews')
            ->where(function ($query) use ($firstId, $secondId): void {
                $query->where('customer_low_id', min($firstId, $secondId))
                    ->where('customer_high_id', max($firstId, $secondId));
            })
            ->delete();
    }
}
