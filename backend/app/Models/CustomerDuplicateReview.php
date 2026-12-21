<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class CustomerDuplicateReview extends Model
{
    protected $guarded = ['id'];

    protected function casts(): array
    {
        return [
            'match_reasons' => 'array',
            'dismissed_at' => 'datetime',
        ];
    }

    public function customerLow(): BelongsTo
    {
        return $this->belongsTo(Customer::class, 'customer_low_id');
    }

    public function customerHigh(): BelongsTo
    {
        return $this->belongsTo(Customer::class, 'customer_high_id');
    }

    public function reviewer(): BelongsTo
    {
        return $this->belongsTo(User::class, 'reviewed_by');
    }
}
