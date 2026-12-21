<?php

namespace App\Services;

use App\Models\Customer;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Str;

class CustomerDeduplicationService
{
    public function findForInput(array $input, ?int $excludeCustomerId = null): Collection
    {
        $email = Str::lower(trim((string) ($input['email'] ?? '')));
        $phone = $this->normalizeDuplicatePhone($input['phone'] ?? null);
        $phoneVariants = $this->duplicatePhoneVariants($input['phone'] ?? null);
        $first = trim((string) ($input['first_name'] ?? ''));
        $middle = trim((string) ($input['middle_name'] ?? ''));
        $last = trim((string) ($input['last_name'] ?? ''));
        $searchName = trim(implode(' ', array_filter([$first, $middle, $last])));
        $firstPrefix = mb_substr($this->normalizeDuplicateName($first), 0, 3);
        $lastPrefix = mb_substr($this->normalizeDuplicateName($last), 0, 3);
        $hasName = $first !== '' && $last !== '';

        if (! $hasName && $email === '' && $phoneVariants === []) {
            return collect();
        }

        $customers = Customer::query()
            ->select([
                'id', 'user_id', 'name', 'first_name', 'middle_name', 'last_name', 'email', 'phone',
                'address', 'date_of_birth', 'license_number', 'license_expiry', 'identification_information',
                'notes', 'referral_source', 'social_profile_url', 'archived_at', 'creation_source',
                'account_linked_at', 'merged_into_customer_id',
            ])
            ->with('user:id,name,first_name,middle_name,last_name,email,phone')
            ->whereNull('merged_into_customer_id')
            ->when($excludeCustomerId, fn (Builder $query) => $query->where('customers.id', '<>', $excludeCustomerId))
            ->where(function (Builder $matches) use ($hasName, $searchName, $firstPrefix, $lastPrefix, $email, $phoneVariants): void {
                if ($hasName) {
                    $matches->where(function (Builder $nameMatches) use ($searchName, $firstPrefix, $lastPrefix): void {
                        $nameMatches->where(fn (Builder $tokens) => $this->applySearch($tokens, $searchName))
                            ->orWhere(function (Builder $prefixes) use ($firstPrefix, $lastPrefix): void {
                                $prefixes->where(fn (Builder $first) => $first
                                    ->where('first_name', 'like', $firstPrefix.'%')
                                    ->orWhere('name', 'like', $firstPrefix.'%')
                                    ->orWhereHas('user', fn (Builder $user) => $user
                                        ->where('first_name', 'like', $firstPrefix.'%')
                                        ->orWhere('name', 'like', $firstPrefix.'%')))
                                    ->orWhere(fn (Builder $last) => $last
                                        ->where('last_name', 'like', $lastPrefix.'%')
                                        ->orWhere('name', 'like', '% '.$lastPrefix.'%')
                                        ->orWhereHas('user', fn (Builder $user) => $user
                                            ->where('last_name', 'like', $lastPrefix.'%')
                                            ->orWhere('name', 'like', '% '.$lastPrefix.'%')));
                            });
                    });
                }

                if ($email !== '') {
                    $matches->orWhere(fn (Builder $emailMatches) => $emailMatches
                        ->whereRaw('LOWER(TRIM(email)) = ?', [$email])
                        ->orWhereHas('user', fn (Builder $user) => $user->whereRaw('LOWER(TRIM(email)) = ?', [$email])));
                }

                if ($phoneVariants !== []) {
                    $matches->orWhere(function (Builder $phoneMatches) use ($phoneVariants): void {
                        $this->whereDuplicatePhoneMatches($phoneMatches, 'phone', $phoneVariants)
                            ->orWhereHas('user', fn (Builder $user) => $this->whereDuplicatePhoneMatches($user, 'phone', $phoneVariants));
                    });
                }
            })
            ->get();

        return $customers->map(function (Customer $customer) use ($input, $email, $phone): ?array {
            $reasons = $this->matchReasons($customer, $input, $email, $phone);

            return $reasons ? $this->candidateData($customer, $reasons) : null;
        })->filter()->sortByDesc(fn (array $candidate): int => count($candidate['match_reasons']))->values();
    }

    public function scan(): Collection
    {
        $customers = Customer::query()
            ->select([
                'id', 'user_id', 'name', 'first_name', 'middle_name', 'last_name', 'email', 'phone',
                'address', 'date_of_birth', 'license_number', 'license_expiry', 'identification_information',
                'notes', 'referral_source', 'social_profile_url', 'archived_at', 'creation_source',
                'account_linked_at', 'merged_into_customer_id',
            ])
            ->with('user:id,name,first_name,middle_name,last_name,email,phone')
            ->whereNull('merged_into_customer_id')
            ->orderBy('id')
            ->get();

        $buckets = [];
        $addToBucket = static function (array &$buckets, string $key, int $id): void {
            if ($key !== '') {
                $buckets[$key][$id] = $id;
            }
        };

        foreach ($customers as $customer) {
            $id = (int) $customer->id;
            foreach ([$customer->email, $customer->user?->email] as $email) {
                $normalized = Str::lower(trim((string) $email));
                $addToBucket($buckets, $normalized === '' ? '' : 'email:'.$normalized, $id);
            }
            foreach ([$customer->phone, $customer->user?->phone] as $phone) {
                $normalized = $this->normalizeDuplicatePhone($phone);
                $addToBucket($buckets, $normalized === '' ? '' : 'phone:'.$normalized, $id);
            }
            foreach ([
                [$customer->first_name, $customer->middle_name, $customer->last_name, $customer->name],
                [$customer->user?->first_name, $customer->user?->middle_name, $customer->user?->last_name, $customer->user?->name],
            ] as [$first, $middle, $last, $fullName]) {
                [$first, , $last] = $this->duplicateNameParts($first, $middle, $last, $fullName);
                $addToBucket($buckets, mb_substr($first, 0, 3) === '' ? '' : 'first:'.mb_substr($first, 0, 3), $id);
                $addToBucket($buckets, mb_substr($last, 0, 3) === '' ? '' : 'last:'.mb_substr($last, 0, 3), $id);
            }
        }

        $pairIds = [];
        foreach ($buckets as $ids) {
            $ids = array_values($ids);
            for ($leftIndex = 0, $count = count($ids); $leftIndex < $count; $leftIndex++) {
                for ($rightIndex = $leftIndex + 1; $rightIndex < $count; $rightIndex++) {
                    $leftId = min($ids[$leftIndex], $ids[$rightIndex]);
                    $rightId = max($ids[$leftIndex], $ids[$rightIndex]);
                    $pairIds["{$leftId}:{$rightId}"] = [$leftId, $rightId];
                }
            }
        }

        $byId = $customers->keyBy('id');

        return collect($pairIds)->map(function (array $pair) use ($byId): ?array {
            $left = $byId->get($pair[0]);
            $right = $byId->get($pair[1]);
            if (! $left || ! $right) {
                return null;
            }

            $reasons = $this->matchReasons($left, [
                'first_name' => $right->first_name,
                'middle_name' => $right->middle_name,
                'last_name' => $right->last_name,
                'name' => $right->name,
                'email' => $right->email,
                'phone' => $right->phone,
                'user' => $right->user,
            ]);
            if (! $reasons) {
                return null;
            }

            return [
                'customer' => $this->candidateData($left, []),
                'possible_duplicate' => $this->candidateData($right, []),
                'match_reasons' => $reasons,
                'confidence' => count(array_intersect($reasons, ['Email address matches', 'Phone number matches'])) > 0
                    ? 'strong'
                    : 'possible',
            ];
        })->filter()->values();
    }

    public function matchReasons(Customer $customer, array $input, ?string $email = null, ?string $phone = null): array
    {
        $email ??= Str::lower(trim((string) ($input['email'] ?? '')));
        $phone ??= $this->normalizeDuplicatePhone($input['phone'] ?? null);
        $reasons = [];

        $emails = array_filter([
            $email,
            Str::lower(trim((string) data_get($input, 'user.email', ''))),
        ]);
        if ($emails !== [] && array_intersect($emails, array_filter([
            Str::lower(trim((string) $customer->email)),
            Str::lower(trim((string) $customer->user?->email)),
        ])) !== []) {
            $reasons[] = 'Email address matches';
        }
        $phones = array_filter([
            $phone,
            $this->normalizeDuplicatePhone(data_get($input, 'user.phone')),
        ]);
        if ($phones !== [] && array_intersect($phones, array_filter([
            $this->normalizeDuplicatePhone($customer->phone),
            $this->normalizeDuplicatePhone($customer->user?->phone),
        ])) !== []) {
            $reasons[] = 'Phone number matches';
        }
        if ($this->customerNameIsSimilar($customer, $input)) {
            $reasons[] = 'Full name is very similar';
        }

        return $reasons;
    }

    public function normalizeDuplicatePhone(?string $phone): string
    {
        $digits = preg_replace('/\D+/', '', (string) $phone) ?? '';
        if (str_starts_with($digits, '63') && strlen($digits) === 12) {
            return '0'.substr($digits, 2);
        }
        if (str_starts_with($digits, '9') && strlen($digits) === 10) {
            return '0'.$digits;
        }

        return $digits;
    }

    public function hasMergedRecordForEmail(?string $email): bool
    {
        $email = Str::lower(trim((string) $email));
        if ($email === '') {
            return false;
        }

        return Customer::query()
            ->whereNotNull('merged_into_customer_id')
            ->whereRaw('LOWER(TRIM(email)) = ?', [$email])
            ->exists();
    }

    private function candidateData(Customer $customer, array $reasons): array
    {
        return [
            'id' => $customer->id,
            'user_id' => $customer->user_id,
            'name' => $customer->name,
            'first_name' => $customer->first_name,
            'middle_name' => $customer->middle_name,
            'last_name' => $customer->last_name,
            'email' => $customer->email,
            'phone' => $customer->phone,
            'address' => $customer->address,
            'date_of_birth' => $customer->date_of_birth,
            'license_number' => $customer->license_number,
            'license_expiry' => $customer->license_expiry,
            'identification_information' => $customer->identification_information,
            'notes' => $customer->notes,
            'referral_source' => $customer->referral_source,
            'social_profile_url' => $customer->social_profile_url,
            'archived_at' => $customer->archived_at,
            'creation_source' => $customer->creation_source,
            'account_linked_at' => $customer->account_linked_at,
            'merged_into_customer_id' => $customer->merged_into_customer_id,
            'user' => $customer->user ? [
                'id' => $customer->user->id,
                'name' => $customer->user->name,
                'email' => $customer->user->email,
                'phone' => $customer->user->phone,
            ] : null,
            'match_reasons' => $reasons,
        ];
    }

    private function applySearch(Builder $query, string $search): Builder
    {
        $terms = preg_split('/\s+/u', trim($search), -1, PREG_SPLIT_NO_EMPTY) ?: [];
        foreach ($terms as $term) {
            $pattern = "%{$term}%";
            $query->where(function (Builder $matches) use ($pattern): void {
                $matches->where('name', 'like', $pattern)
                    ->orWhere('first_name', 'like', $pattern)
                    ->orWhere('middle_name', 'like', $pattern)
                    ->orWhere('last_name', 'like', $pattern)
                    ->orWhere('email', 'like', $pattern)
                    ->orWhere('phone', 'like', $pattern)
                    ->orWhereHas('user', fn (Builder $user) => $user
                        ->where('name', 'like', $pattern)
                        ->orWhere('first_name', 'like', $pattern)
                        ->orWhere('middle_name', 'like', $pattern)
                        ->orWhere('last_name', 'like', $pattern)
                        ->orWhere('email', 'like', $pattern)
                        ->orWhere('phone', 'like', $pattern));
            });
        }

        return $query;
    }

    private function whereDuplicatePhoneMatches(Builder $query, string $column, array $variants): Builder
    {
        $expression = $this->duplicatePhoneDigitsExpression($column);
        $placeholders = implode(', ', array_fill(0, count($variants), '?'));

        return $query->whereRaw("{$expression} IN ({$placeholders})", $variants);
    }

    private function duplicatePhoneDigitsExpression(string $column): string
    {
        return "REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE({$column}, '+', ''), ' ', ''), '-', ''), '(', ''), ')', ''), '.', ''), '/', '')";
    }

    private function duplicatePhoneVariants(?string $phone): array
    {
        $digits = preg_replace('/\D+/', '', (string) $phone) ?? '';
        if ($digits === '') {
            return [];
        }

        $variants = [$digits];
        if (str_starts_with($digits, '63') && strlen($digits) === 12) {
            $variants[] = '0'.substr($digits, 2);
            $variants[] = substr($digits, 2);
        } elseif (str_starts_with($digits, '0') && strlen($digits) === 11) {
            $variants[] = '63'.substr($digits, 1);
            $variants[] = substr($digits, 1);
        } elseif (str_starts_with($digits, '9') && strlen($digits) === 10) {
            $variants[] = '0'.$digits;
            $variants[] = '63'.$digits;
        }

        return array_values(array_unique($variants));
    }

    private function customerNameIsSimilar(Customer $customer, array $input): bool
    {
        $inputRepresentations = [[
            $input['first_name'] ?? null,
            $input['middle_name'] ?? null,
            $input['last_name'] ?? null,
            $input['name'] ?? null,
        ]];
        if ($linkedUser = data_get($input, 'user')) {
            $inputRepresentations[] = [
                data_get($linkedUser, 'first_name'),
                data_get($linkedUser, 'middle_name'),
                data_get($linkedUser, 'last_name'),
                data_get($linkedUser, 'name'),
            ];
        }

        $representations = [
            [$customer->first_name, $customer->middle_name, $customer->last_name, $customer->name],
        ];
        if ($customer->user) {
            $representations[] = [
                $customer->user->first_name,
                $customer->user->middle_name,
                $customer->user->last_name,
                $customer->user->name,
            ];
        }

        foreach ($representations as [$first, $middle, $last, $fullName]) {
            [$candidateFirst, $candidateMiddle, $candidateLast] = $this->duplicateNameParts($first, $middle, $last, $fullName);
            foreach ($inputRepresentations as [$inputFirst, $inputMiddle, $inputLast, $inputFullName]) {
                [$inputFirst, $inputMiddle, $inputLast] = $this->duplicateNameParts(
                    $inputFirst,
                    $inputMiddle,
                    $inputLast,
                    $inputFullName,
                );
                $middleConflicts = $inputMiddle !== ''
                    && $candidateMiddle !== ''
                    && ! $this->duplicateNamePartIsSimilar($inputMiddle, $candidateMiddle);
                if (
                    ! $middleConflicts
                    && $candidateFirst !== ''
                    && $candidateLast !== ''
                    && $inputFirst !== ''
                    && $inputLast !== ''
                    && $this->duplicateNamePartIsSimilar($inputFirst, $candidateFirst)
                    && $this->duplicateNamePartIsSimilar($inputLast, $candidateLast)
                ) {
                    return true;
                }

                if (! $middleConflicts) {
                    $inputName = $this->normalizeDuplicateName(
                        trim(implode(' ', array_filter([$inputFirst, $inputMiddle, $inputLast]))) ?: (string) $inputFullName,
                    );
                    $candidateName = $this->normalizeDuplicateName(
                        trim(implode(' ', array_filter([$first, $middle, $last]))) ?: (string) $fullName,
                    );
                    if ($inputName !== '' && $candidateName !== '') {
                        similar_text($inputName, $candidateName, $similarity);
                        if ($similarity >= 90) {
                            return true;
                        }
                    }
                }
            }
        }

        return false;
    }

    private function duplicateNameParts(?string $first, ?string $middle, ?string $last, ?string $fullName): array
    {
        $parts = preg_split('/\s+/u', $this->normalizeDuplicateName((string) $fullName), -1, PREG_SPLIT_NO_EMPTY) ?: [];
        if (count($parts) >= 2) {
            $first = $this->normalizeDuplicateName((string) $first);
            $middle = $this->normalizeDuplicateName((string) $middle);
            $last = $this->normalizeDuplicateName((string) $last);
            if ($first === '') {
                $first = array_shift($parts);
            } elseif (($parts[0] ?? null) === $first) {
                array_shift($parts);
            }
            if ($last === '') {
                $last = array_pop($parts);
            } elseif (end($parts) === $last) {
                array_pop($parts);
            }

            return [$first, $middle ?: $this->normalizeDuplicateName(implode(' ', $parts)), $last];
        }

        return [
            $this->normalizeDuplicateName((string) $first),
            $this->normalizeDuplicateName((string) $middle),
            $this->normalizeDuplicateName((string) $last),
        ];
    }

    private function duplicateNamePartIsSimilar(string $left, string $right): bool
    {
        if ($left === $right) {
            return true;
        }
        if (min(mb_strlen($left), mb_strlen($right)) < 5) {
            return false;
        }

        similar_text($left, $right, $similarity);

        return $similarity >= 85;
    }

    private function normalizeDuplicateName(string $name): string
    {
        $name = Str::lower(trim($name));
        $name = preg_replace('/[^\p{L}\p{N}]+/u', ' ', $name) ?? $name;

        return trim(preg_replace('/\s+/u', ' ', $name) ?? $name);
    }
}
