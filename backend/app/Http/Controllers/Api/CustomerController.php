<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Customer;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\Request;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Facades\DB;
use App\Models\Booking;
use App\Models\IpBlock;
use App\Services\CustomerPhoneVerificationService;
use App\Services\CustomerLoyaltyService;
use App\Services\CustomerDeduplicationService;
use App\Services\CustomerMergeService;
use App\Models\CustomerMerge;
use Illuminate\Pagination\LengthAwarePaginator;
use App\Support\AuditLogger;
use Illuminate\Validation\Rule;

class CustomerController extends Controller
{
    public function profile(Request $request, CustomerLoyaltyService $loyalty)
    {
        $customer = $request->user()?->customer;
        if ($customer) $loyalty->sync($customer);
        return $customer?->load('attachments')->setAttribute('loyalty', $loyalty->summary($customer))
            ?? response()->json(['message' => 'Your account is not linked to a customer profile.'], 404);
    }

    public function updateSocialProfile(Request $request)
    {
        $customer = $request->user()?->customer;
        abort_unless($customer, 404, 'Your account is not linked to a customer profile.');

        $data = $request->validate([
            'social_profile_url' => ['nullable', 'url', 'max:2048'],
        ]);
        $customer->update(['social_profile_url' => $data['social_profile_url'] ?? null]);

        return $customer->fresh()->load('attachments');
    }

    public function completeOnboarding(Request $request, CustomerPhoneVerificationService $verification)
    {
        $customer = $request->user()?->customer;
        abort_unless($customer, 404, 'Your account is not linked to a customer profile.');

        $data = $request->validate([
            'first_name' => ['required', 'string', 'min:2', 'max:100'],
            'last_name' => ['required', 'string', 'min:2', 'max:100'],
            'date_of_birth' => ['nullable', 'date', 'before:today'],
            'address' => ['required', 'string', 'min:5', 'max:1000'],
            'phone' => ['nullable', 'string', 'max:40'],
            'referral_source' => ['required', 'in:facebook,tiktok,google_search,word_of_mouth'],
            'social_profile_url' => ['nullable', 'url', 'max:2048'],
        ]);

        $firstName = trim($data['first_name']);
        $lastName = trim($data['last_name']);
        abort_if($firstName === '' || $lastName === '', 422, 'First name and last name are required.');

        $phone = $data['phone'] ? $verification->normalizePhone($data['phone']) : null;
        abort_if($data['phone'] && ! $phone, 422, 'Enter a valid Philippine mobile number.');

        DB::transaction(function () use ($customer, $data, $firstName, $lastName, $phone) {
            $phoneChanged = ($customer->phone ?? null) !== $phone;
            $name = trim($firstName.' '.$lastName);
            $customer->update([
                'name' => $name,
                'first_name' => $firstName,
                'last_name' => $lastName,
                'date_of_birth' => $data['date_of_birth'] ?? null,
                'address' => trim($data['address']),
                'phone' => $phone,
                'phone_verified_at' => $phoneChanged ? null : $customer->phone_verified_at,
                'referral_source' => $data['referral_source'],
                'social_profile_url' => $data['social_profile_url'] ?? null,
                'onboarding_completed_at' => now(),
            ]);
            $customer->user()->update([
                'name' => $name,
                'first_name' => $firstName,
                'last_name' => $lastName,
                'date_of_birth' => $data['date_of_birth'] ?? null,
                'phone' => $phone,
            ]);
        });

        return $request->user()->fresh()->load('customer.attachments');
    }

    public function sendPhoneVerification(Request $request, CustomerPhoneVerificationService $verification)
    {
        $customer = $request->user()?->customer;
        abort_unless($customer, 404, 'Your account is not linked to a customer profile.');
        $data = $request->validate(['phone' => ['required', 'string', 'max:40']]);
        $phone = $verification->normalizePhone($data['phone']);
        abort_unless($phone, 422, 'Enter a valid Philippine mobile number.');

        if ($customer->phone_verification_sent_at?->gt(now()->subSeconds(60))) {
            abort(429, 'Please wait before requesting another verification code.');
        }

        try {
            $verification->sendCode($customer, $phone);
        } catch (\Illuminate\Http\Client\HttpClientException|\RuntimeException $exception) {
            report($exception);
            abort(502, 'Unable to send the verification code. Please try again.');
        }

        return ['phone' => $phone, 'message' => 'Verification code sent.'];
    }

    public function verifyPhone(Request $request, CustomerPhoneVerificationService $verification)
    {
        $customer = $request->user()?->customer;
        abort_unless($customer, 404, 'Your account is not linked to a customer profile.');
        $data = $request->validate(['code' => ['required', 'digits:6']]);

        try {
            $verification->verifyCode($customer, $data['code']);
        } catch (\RuntimeException $exception) {
            abort(422, $exception->getMessage());
        }

        return ['phone_verified_at' => $customer->fresh()->phone_verified_at, 'message' => 'Phone number verified.'];
    }

    public function uploadOnboardingAttachments(Request $request)
    {
        $customer = $request->user()?->customer;
        abort_unless($customer, 404, 'Your account is not linked to a customer profile.');
        $data = $request->validate([
            'attachments' => ['required', 'array', 'min:1'],
            'attachments.*.category' => ['required', 'in:license,ltms,secondary_id,selfie_license'],
            'attachments.*.file' => ['required', 'image', 'max:20480'],
        ]);

        DB::transaction(fn () => $this->storeAttachments($customer, $data['attachments']));

        return $customer->fresh('attachments');
    }

    public function index(Request $request)
    {
        $this->requireCustomerStaff($request);
        $customers = Customer::with(['user:id,name,first_name,middle_name,last_name,email,phone,email_verified_at,last_login_ip', 'user.socialAccounts:id,user_id,provider,provider_user_id,provider_email,provider_profile_url', 'attachments', 'bookings' => fn ($query) => $query
            ->whereNotIn('status', ['cancelled', 'rejected'])
            ->with('payments')])
            ->withCount(['bookings' => fn ($query) => $query->whereNotIn('status', ['cancelled', 'rejected'])])
            ->whereNull('merged_into_customer_id')
            ->when(! $request->boolean('include_archived'), fn ($query) => $query->whereNull('archived_at'))
            ->when($request->filled('search'), fn ($query) => $this->applySearch($query, trim((string) $request->input('search'))))
            ->latest()
            ->paginate(min(100, max(1, (int) $request->input('per_page', 15))));

        $customers->getCollection()->transform(function (Customer $customer) {
            $customer->setAttribute('outstanding_balance', $customer->bookings->sum(fn ($booking) => $booking->balance));
            $customer->setAttribute('ip_block_scopes', IpBlock::where('ip_address', $customer->user?->last_login_ip)->pluck('scope')->values());
            $customer->unsetRelation('bookings');

            return $customer;
        });

        return $customers;
    }

    public function search(Request $request)
    {
        $this->requireCustomerStaff($request);
        return Customer::query()
            ->select(['id', 'user_id', 'name', 'first_name', 'middle_name', 'last_name', 'email', 'phone', 'archived_at', 'created_at'])
            ->with('user:id,name,first_name,middle_name,last_name,username,email,phone')
            ->whereNull('merged_into_customer_id')
            ->when(! $request->boolean('include_archived'), fn ($query) => $query->whereNull('archived_at'))
            ->when($request->filled('search'), fn ($query) => $this->applySearch($query, trim((string) $request->input('search'))))
            ->latest()
            ->orderByDesc('id')
            ->paginate(min(100, max(1, (int) $request->input('per_page', 20))));
    }

    public function possibleDuplicates(Request $request, CustomerDeduplicationService $deduplication)
    {
        $this->requireCustomerStaff($request);
        $data = $request->validate([
            'first_name' => ['required', 'string', 'min:2', 'max:100'],
            'middle_name' => ['nullable', 'string', 'max:100'],
            'last_name' => ['required', 'string', 'min:2', 'max:100'],
            'email' => ['nullable', 'email', 'max:255'],
            'phone' => ['nullable', 'string', 'max:40'],
            'exclude_customer_id' => ['nullable', 'integer', 'exists:customers,id'],
        ]);
        $duplicates = $deduplication->findForInput($data, isset($data['exclude_customer_id']) ? (int) $data['exclude_customer_id'] : null);

        return response()->json(['data' => $duplicates, 'total' => $duplicates->count()]);
    }

    public function duplicateCandidates(
        Request $request,
        CustomerDeduplicationService $deduplication,
        CustomerMergeService $merges,
    ): LengthAwarePaginator {
        $this->requireCustomerStaff($request);
        $page = max(1, (int) $request->input('page', 1));
        $perPage = min(50, max(1, (int) $request->input('per_page', 20)));
        $candidates = $deduplication->scan();
        $includeDismissed = $request->boolean('include_dismissed');
        $dismissed = DB::table('customer_duplicate_reviews')
            ->get(['customer_low_id', 'customer_high_id'])
            ->mapWithKeys(fn ($review) => ["{$review->customer_low_id}:{$review->customer_high_id}" => true]);
        $candidates = $candidates->reject(function (array $candidate) use ($dismissed, $includeDismissed): bool {
            $ids = [
                (int) $candidate['customer']['id'],
                (int) $candidate['possible_duplicate']['id'],
            ];
            sort($ids);

            return $dismissed->has("{$ids[0]}:{$ids[1]}") !== $includeDismissed;
        })->sortBy(fn (array $candidate): int => $candidate['confidence'] === 'strong' ? 0 : 1)->values();

        $paginator = new LengthAwarePaginator(
            $candidates->forPage($page, $perPage)->values(),
            $candidates->count(),
            $perPage,
            $page,
            ['path' => $request->url(), 'query' => $request->query()],
        );
        $customerIds = $paginator->getCollection()
            ->flatMap(fn (array $candidate) => [
                $candidate['customer']['id'],
                $candidate['possible_duplicate']['id'],
            ])->unique()->all();
        $records = Customer::query()
            ->whereIn('id', $customerIds)
            ->with('loyaltyRewards')
            ->get()
            ->keyBy('id');
        $paginator->setCollection($paginator->getCollection()->map(function (array $candidate) use ($records, $merges, $deduplication): array {
            $first = $records->get($candidate['customer']['id']);
            $second = $records->get($candidate['possible_duplicate']['id']);
            if (! $first || ! $second) {
                return $candidate;
            }
            $preview = $merges->preview($first, $second, $deduplication);

            return [
                ...$candidate,
                'merge_conflicts' => $preview['conflicts'],
                'merge_blockers' => $preview['blockers'],
            ];
        }));

        return $paginator;
    }

    public function dismissDuplicateCandidate(
        Request $request,
        Customer $customer,
        Customer $candidate,
        CustomerDeduplicationService $deduplication,
    ) {
        $this->requireCustomerStaff($request);
        abort_if($customer->id === $candidate->id, 422, 'Choose two different customer records.');
        $candidate->loadMissing('user');
        $reasons = $deduplication->matchReasons($customer, [
            'first_name' => $candidate->first_name,
            'middle_name' => $candidate->middle_name,
            'last_name' => $candidate->last_name,
            'name' => $candidate->name,
            'email' => $candidate->email,
            'phone' => $candidate->phone,
            'user' => $candidate->user,
        ]);
        abort_if($reasons === [], 409, 'These records no longer match the duplicate review criteria.');
        $lowId = min($customer->id, $candidate->id);
        $highId = max($customer->id, $candidate->id);
        DB::table('customer_duplicate_reviews')->updateOrInsert(
            ['customer_low_id' => $lowId, 'customer_high_id' => $highId],
            [
                'reviewed_by' => $request->user()->id,
                'match_reasons' => json_encode($reasons, JSON_THROW_ON_ERROR),
                'dismissed_at' => now(),
                'updated_at' => now(),
                'created_at' => now(),
            ],
        );
        AuditLogger::record(
            'account',
            'customer_duplicate_dismissed',
            "Marked customer #{$customer->id} and customer #{$candidate->id} as distinct records",
            $customer,
            ['other_customer_id' => $candidate->id, 'match_reasons' => $reasons],
        );

        return response()->noContent();
    }

    public function reopenDuplicateCandidate(Request $request, Customer $customer, Customer $candidate)
    {
        $this->requireCustomerStaff($request);
        $lowId = min($customer->id, $candidate->id);
        $highId = max($customer->id, $candidate->id);
        DB::table('customer_duplicate_reviews')
            ->where('customer_low_id', $lowId)
            ->where('customer_high_id', $highId)
            ->delete();

        return response()->noContent();
    }

    public function mergeCustomers(
        Request $request,
        CustomerMergeService $merges,
        CustomerDeduplicationService $deduplication,
    ) {
        $this->requireCustomerStaff($request);
        $data = $request->validate([
            'canonical_customer_id' => ['required', 'integer', 'exists:customers,id'],
            'duplicate_customer_id' => ['required', 'integer', 'exists:customers,id', 'different:canonical_customer_id'],
            'field_choices' => ['nullable', 'array'],
            'field_choices.*' => ['required', Rule::in(['canonical', 'duplicate'])],
        ]);

        $merge = $merges->merge(
            (int) $data['canonical_customer_id'],
            (int) $data['duplicate_customer_id'],
            $data['field_choices'] ?? [],
            $request->user(),
            $deduplication,
        );

        return response()->json($merge, 201);
    }

    public function mergeHistory(Request $request)
    {
        $this->requireCustomerStaff($request);

        return CustomerMerge::query()
            ->with(['canonicalCustomer:id,name,archived_at', 'duplicateCustomer:id,name,archived_at', 'performer:id,name'])
            ->latest()
            ->paginate(min(50, max(1, (int) $request->input('per_page', 20))));
    }

    public function undoMerge(Request $request, CustomerMerge $customerMerge, CustomerMergeService $merges)
    {
        $this->requireCustomerStaff($request);

        return response()->json($merges->undo($customerMerge, $request->user()));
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
                        ->orWhere('username', 'like', $pattern)
                        ->orWhere('email', 'like', $pattern)
                        ->orWhere('phone', 'like', $pattern));
            });
        }

        return $query;
    }

    public function summary(Request $request)
    {
        $this->requireCustomerStaff($request);
        $customers = Customer::query()
            ->whereNull('archived_at')
            ->whereNull('merged_into_customer_id')
            ->withCount(['bookings' => fn ($query) => $query->whereNotIn('status', ['cancelled', 'rejected'])])
            ->get(['id', 'name']);
        $balances = Customer::whereNull('archived_at')->whereNull('merged_into_customer_id')->with(['bookings' => fn ($query) => $query
            ->whereNotIn('status', ['cancelled', 'rejected'])
            ->with('payments')])
            ->get();

        $topCustomer = $customers->sortByDesc('bookings_count')->first();
        $totalReceivable = $balances->sum(fn (Customer $customer) => $customer->bookings->sum(fn ($booking) => $booking->balance));

        return [
            'total_customers' => Customer::whereNull('archived_at')->whereNull('merged_into_customer_id')->count(),
            'top_customer' => $topCustomer ? [
                'id' => $topCustomer->id,
                'name' => $topCustomer->name,
                'bookings_count' => $topCustomer->bookings_count,
            ] : null,
            'total_receivable' => (float) $totalReceivable,
        ];
    }

    public function store(Request $request, CustomerDeduplicationService $deduplication)
    {
        $this->requireCustomerStaff($request);
        $rules = $this->rules();
        $rules['source_system'] = ['prohibited_unless:creation_source,import', 'required_if:creation_source,import', 'string', 'max:64'];
        $rules['source_identifier'] = ['prohibited_unless:creation_source,import', 'required_if:creation_source,import', 'string', 'max:191'];
        $data = $request->validate($rules);
        $creationSource = $data['creation_source'] ?? 'staff';
        $allowDuplicate = (bool) ($data['allow_duplicate'] ?? false);
        $sourceSystem = $data['source_system'] ?? null;
        $sourceIdentifier = $data['source_identifier'] ?? null;
        unset($data['allow_duplicate']);
        $existingImport = $creationSource === 'import'
            ? Customer::query()
                ->where('source_system', $sourceSystem)
                ->where('source_identifier', $sourceIdentifier)
                ->first()
            : null;
        abort_if($existingImport?->merged_into_customer_id, 409, 'This import identity belongs to a merged customer record.');
        $possibleDuplicates = $deduplication->findForInput(
            $this->duplicateSearchInput($data),
            $existingImport?->id,
        );
        if ($possibleDuplicates->isNotEmpty() && ! $allowDuplicate) {
            return response()->json([
                'message' => 'Similar customer records already exist. Review them before continuing.',
                'data' => $possibleDuplicates,
                'total' => $possibleDuplicates->count(),
            ], 409);
        }
        $data['name'] = $this->compositeName($data);
        $attachments = $data['attachments'] ?? [];
        unset($data['attachments']);
        $data['creation_source'] = $creationSource;
        $customer = $existingImport ?? new Customer();
        $customer->fill($data);
        $customer->save();
        $this->syncLinkedUser($customer);
        $this->storeAttachments($customer, $attachments);
        if ($possibleDuplicates->isNotEmpty()) {
            AuditLogger::record(
                'account',
                'customer_duplicate_creation_confirmed',
                "Created customer #{$customer->id} after reviewing possible duplicates",
                $customer,
                ['possible_duplicate_ids' => $possibleDuplicates->pluck('id')->all()],
            );
        }

        return response()->json($customer->load('attachments'), $existingImport ? 200 : 201);
    }

    private function duplicateSearchInput(array $data): array
    {
        $first = trim((string) ($data['first_name'] ?? ''));
        $middle = trim((string) ($data['middle_name'] ?? ''));
        $last = trim((string) ($data['last_name'] ?? ''));
        if (($first === '' || $last === '') && filled($data['name'] ?? null)) {
            $parts = preg_split('/\s+/u', trim((string) $data['name']), -1, PREG_SPLIT_NO_EMPTY) ?: [];
            if ($parts !== []) {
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
                $middle = $middle ?: implode(' ', $parts);
            }
        }

        return [
            'first_name' => $first,
            'middle_name' => $middle,
            'last_name' => $last,
            'email' => $data['email'] ?? null,
            'phone' => $data['phone'] ?? null,
        ];
    }

    private function isCustomerStaff(Request $request): bool
    {
        return in_array($request->user()?->role, ['owner', 'co_owner', 'it_management', 'staff'], true);
    }

    private function requireCustomerStaff(Request $request): void
    {
        abort_unless($this->isCustomerStaff($request), 403, 'Only staff can manage customer records.');
    }

    private function authorizeCustomerAccess(Request $request, Customer $customer): void
    {
        if ($this->isCustomerStaff($request)) {
            return;
        }
        abort_unless((int) $request->user()?->customer?->id === (int) $customer->id, 403, 'You cannot access another customer record.');
    }

    public function show(Request $request, Customer $customer, CustomerLoyaltyService $loyalty)
    {
        $this->requireCustomerStaff($request);
        abort_if($customer->merged_into_customer_id, 410, 'This customer record has been merged.');
        $customer->load([
            'user:id,name,first_name,last_name,email,email_verified_at,last_login_ip',
            'user.socialAccounts:id,user_id,provider,provider_user_id,provider_email,provider_profile_url',
            'bookings' => fn ($query) => $query->when(! request()->boolean('include_archived') && $customer->archived_at, fn ($query) => $query->whereRaw('1 = 0'))->latest('pickup_at'),
            'bookings.vehicle',
            'bookings.payments',
            'attachments',
        ])->setAttribute('ip_block_scopes', IpBlock::where('ip_address', $customer->user?->last_login_ip)->pluck('scope')->values());

        return $customer->setAttribute('loyalty', $loyalty->summary($customer));
    }

    public function update(
        Request $request,
        Customer $customer,
        CustomerDeduplicationService $deduplication,
    )
    {
        $this->authorizeCustomerAccess($request, $customer);
        abort_if($customer->merged_into_customer_id, 410, 'This customer record has been merged and cannot be edited.');
        $data = $request->validate($this->rules());
        $allowDuplicate = (bool) ($data['allow_duplicate'] ?? false);
        unset($data['creation_source'], $data['allow_duplicate']);
        if ($this->isCustomerStaff($request)) {
            $possibleDuplicates = $deduplication->findForInput(
                $this->duplicateSearchInput($data),
                $customer->id,
            );
            if ($possibleDuplicates->isNotEmpty() && ! $allowDuplicate) {
                return response()->json([
                    'message' => 'Similar customer records already exist. Review them before continuing.',
                    'data' => $possibleDuplicates,
                    'total' => $possibleDuplicates->count(),
                ], 409);
            }
        }
        $data['name'] = $this->compositeName($data, $customer);
        foreach (['first_name', 'middle_name', 'last_name'] as $part) {
            if (! array_key_exists($part, $data)) {
                $data[$part] = $customer->{$part};
            }
        }
        $attachments = $data['attachments'] ?? [];
        unset($data['attachments']);
        $customer->update($data);
        $this->syncLinkedUser($customer->fresh());
        $this->storeAttachments($customer, $attachments);
        if (($possibleDuplicates ?? collect())->isNotEmpty()) {
            AuditLogger::record(
                'account',
                'customer_duplicate_update_confirmed',
                "Updated customer #{$customer->id} after reviewing possible duplicates",
                $customer,
                ['possible_duplicate_ids' => $possibleDuplicates->pluck('id')->all()],
            );
        }

        return $customer->fresh('attachments');
    }

    public function destroy(Request $request, Customer $customer)
    {
        $this->requireCustomerStaff($request);
        abort_if($customer->merged_into_customer_id, 410, 'This customer record has already been merged.');
        $customer->update(['archived_at' => now()]);

        return response()->noContent();
    }

    public function restore(Request $request, Customer $customer)
    {
        $this->requireCustomerStaff($request);
        abort_if($customer->merged_into_customer_id, 410, 'A merged customer record cannot be restored directly.');
        $customer->update(['archived_at' => null]);

        return response()->json($customer->fresh());
    }

    public function blockIp(Request $request, Customer $customer)
    {
        $data = $request->validate([
            'scope' => ['required', 'in:all,bookings'],
            'reason' => ['nullable', 'string', 'max:255'],
            'delete_bookings' => ['sometimes', 'boolean'],
        ]);
        $ip = $customer->user?->last_login_ip;
        abort_unless($ip, 422, 'This customer has no recorded login IP address.');

        IpBlock::updateOrCreate(
            ['ip_address' => $ip, 'scope' => $data['scope']],
            ['reason' => $data['reason'] ?? null, 'blocked_by' => $request->user()->id],
        );

        if ($request->boolean('delete_bookings')) {
            $this->deleteRemovableBookings($customer);
        }

        return response()->json(['message' => 'The customer IP address has been blocked.', 'ip_address' => $ip]);
    }

    public function unblockIp(Customer $customer)
    {
        $ip = $customer->user?->last_login_ip;
        abort_unless($ip, 422, 'This customer has no recorded login IP address.');
        IpBlock::where('ip_address', $ip)->delete();

        return response()->noContent();
    }

    public function purgeBookings(Customer $customer)
    {
        $deleted = $this->deleteRemovableBookings($customer);

        return response()->json(['deleted' => $deleted]);
    }

    private function deleteRemovableBookings(Customer $customer): int
    {
        return DB::transaction(function () use ($customer) {
            return $customer->bookings()->whereIn('status', [Booking::PENDING, Booking::REJECTED, Booking::CANCELLED])->delete();
        });
    }

    public function destroyAttachment(Request $request, Customer $customer, \App\Models\CustomerAttachment $attachment)
    {
        $this->authorizeCustomerAccess($request, $customer);
        abort_unless($attachment->customer_id === $customer->id, 404);
        \Illuminate\Support\Facades\Storage::disk('public')->delete($attachment->path);
        $attachment->delete();

        return response()->noContent();
    }

    private function rules(): array
    {
        return [
            'name' => ['nullable', 'string', 'max:150'],
            'first_name' => ['nullable', 'string', 'max:100'],
            'middle_name' => ['nullable', 'string', 'max:100'],
            'last_name' => ['nullable', 'string', 'max:100'],
            'email' => ['nullable', 'email'],
            'phone' => ['nullable', 'string', 'max:40'],
            'address' => ['nullable', 'string'],
            'date_of_birth' => ['nullable', 'date'],
            'license_number' => ['nullable', 'string'],
            'license_expiry' => ['nullable', 'date'],
            'identification_information' => ['nullable', 'string'],
            'notes' => ['nullable', 'string'],
            'referral_source' => ['nullable', 'in:facebook,tiktok,google_search,word_of_mouth'],
            'social_profile_url' => ['nullable', 'url', 'max:2048'],
            'creation_source' => ['sometimes', 'in:staff,booking,registration,oauth,partner,import'],
            'allow_duplicate' => ['sometimes', 'boolean'],
            'attachments' => ['nullable', 'array'],
            'attachments.*.category' => ['required', 'in:license,ltms,proof_of_billing,secondary_id,selfie_license'],
            'attachments.*.file' => ['required', 'image', 'max:20480'],
        ];
    }

    private function compositeName(array $data, ?Customer $customer = null): string
    {
        $parts = array_filter([$data['first_name'] ?? null, $data['middle_name'] ?? null, $data['last_name'] ?? null], fn ($part) => filled(trim((string) $part)));

        return $parts ? implode(' ', $parts) : ($data['name'] ?? $customer?->name ?? '');
    }

    private function syncLinkedUser(Customer $customer): void
    {
        if (! $customer->user) {
            return;
        }

        $parts = array_filter([$customer->first_name, $customer->middle_name, $customer->last_name], fn ($part) => filled(trim((string) $part)));
        $customer->user->update([
            'first_name' => $customer->first_name,
            'middle_name' => $customer->middle_name,
            'last_name' => $customer->last_name,
            'name' => $parts ? implode(' ', $parts) : $customer->name,
            'date_of_birth' => $customer->date_of_birth,
        ]);
    }

    private function storeAttachments(Customer $customer, array $attachments): void
    {
        $limits = ['license' => 2, 'ltms' => 4, 'proof_of_billing' => 5, 'secondary_id' => 2, 'selfie_license' => 1];
        foreach ($attachments as $attachment) {
            $category = $attachment['category'];
            abort_if($customer->attachments()->where('category', $category)->count() >= $limits[$category], 422, "The {$category} attachment limit has been reached.");
            /** @var UploadedFile $file */
            $file = $attachment['file'];
            $path = $file->store('customers', 'public');
            abort_unless(is_string($path) && Storage::disk('public')->exists($path), 500, 'The customer attachment could not be saved. Check storage permissions and disk configuration.');
            $customer->attachments()->create(['category' => $category, 'path' => $path]);
        }
    }
}
