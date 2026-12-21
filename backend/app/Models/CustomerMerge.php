<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class CustomerMerge extends Model
{
    protected $guarded = ['id'];

    protected function casts(): array
    {
        return [
            'original_canonical' => 'array',
            'original_duplicate' => 'array',
            'applied_canonical' => 'array',
            'field_decisions' => 'array',
            'moved_records' => 'array',
            'undone_at' => 'datetime',
        ];
    }

    public function canonicalCustomer(): BelongsTo
    {
        return $this->belongsTo(Customer::class, 'canonical_customer_id');
    }

    public function duplicateCustomer(): BelongsTo
    {
        return $this->belongsTo(Customer::class, 'duplicate_customer_id');
    }

    public function performer(): BelongsTo
    {
        return $this->belongsTo(User::class, 'performed_by');
    }
}
