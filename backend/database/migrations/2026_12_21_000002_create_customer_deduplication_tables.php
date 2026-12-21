<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('customer_merges', function (Blueprint $table): void {
            $table->id();
            $table->foreignId('canonical_customer_id')->constrained('customers')->restrictOnDelete();
            $table->foreignId('duplicate_customer_id')->constrained('customers')->restrictOnDelete();
            $table->foreignId('performed_by')->nullable()->constrained('users')->nullOnDelete();
            $table->foreignId('undone_by')->nullable()->constrained('users')->nullOnDelete();
            $table->json('original_canonical')->nullable();
            $table->json('original_duplicate')->nullable();
            $table->json('applied_canonical')->nullable();
            $table->json('field_decisions')->nullable();
            $table->json('moved_records')->nullable();
            $table->timestamp('undone_at')->nullable();
            $table->timestamps();
            $table->index(['canonical_customer_id', 'undone_at']);
            $table->index(['duplicate_customer_id', 'undone_at']);
        });

        Schema::create('customer_duplicate_reviews', function (Blueprint $table): void {
            $table->id();
            $table->foreignId('customer_low_id')->constrained('customers')->restrictOnDelete();
            $table->foreignId('customer_high_id')->constrained('customers')->restrictOnDelete();
            $table->foreignId('reviewed_by')->nullable()->constrained('users')->nullOnDelete();
            $table->json('match_reasons')->nullable();
            $table->timestamp('dismissed_at');
            $table->timestamps();
            $table->unique(['customer_low_id', 'customer_high_id'], 'customer_duplicate_review_pair_unique');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('customer_duplicate_reviews');
        Schema::dropIfExists('customer_merges');
    }
};
