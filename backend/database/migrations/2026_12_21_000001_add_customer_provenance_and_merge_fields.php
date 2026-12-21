<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('customers', function (Blueprint $table): void {
            $table->string('creation_source', 32)->default('legacy');
            $table->string('source_system', 64)->nullable();
            $table->string('source_identifier', 191)->nullable();
            $table->timestamp('account_linked_at')->nullable();
            $table->foreignId('merged_into_customer_id')->nullable()->constrained('customers')->restrictOnDelete();
            $table->timestamp('merged_at')->nullable();
            $table->unique(['source_system', 'source_identifier'], 'customers_source_identity_unique');
            $table->index(['merged_into_customer_id', 'merged_at'], 'customers_merge_status_index');
        });
    }

    public function down(): void
    {
        Schema::table('customers', function (Blueprint $table): void {
            $table->dropUnique('customers_source_identity_unique');
            $table->dropIndex('customers_merge_status_index');
            $table->dropConstrainedForeignId('merged_into_customer_id');
            $table->dropColumn([
                'creation_source',
                'source_system',
                'source_identifier',
                'account_linked_at',
                'merged_at',
            ]);
        });
    }
};
