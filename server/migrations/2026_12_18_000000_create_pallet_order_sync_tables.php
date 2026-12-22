<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/*
 * Orders of a store in Pallet: which store ships from which warehouse and by what rules, how far each order is in step,
 * what happened, and what the two disagree on. Empty where Pallet is not installed.
 */
return new class extends Migration {
    public function up(): void
    {
        $schema = Schema::connection(config('storefront.connection.db'));

        if (!$schema->hasTable('pallet_store_maps')) {
            $schema->create('pallet_store_maps', function (Blueprint $table) {
                $table->increments('id');
                $table->uuid('uuid')->unique();
                $table->uuid('company_uuid')->index();
                // a store, a network, or a store's orders in one network
                $table->uuid('store_uuid')->nullable()->index();
                $table->uuid('network_uuid')->nullable()->index();
                $table->uuid('warehouse_uuid');
                $table->text('rules')->nullable();
                $table->boolean('is_active')->default(true);
                // orders placed before this are left alone
                $table->timestamp('started_at')->nullable();
                $table->uuid('created_by_uuid')->nullable();
                $table->timestamps();
                $table->softDeletes();
            });
        }

        if (!$schema->hasTable('pallet_order_syncs')) {
            $schema->create('pallet_order_syncs', function (Blueprint $table) {
                $table->increments('id');
                $table->uuid('uuid')->unique();
                $table->uuid('company_uuid')->index();
                $table->uuid('map_uuid')->nullable()->index();
                // one row for an order, so it is never made twice
                $table->uuid('order_uuid')->unique();
                $table->string('order_id', 191)->nullable();
                $table->uuid('checkout_uuid')->nullable()->index();
                $table->uuid('sales_order_uuid')->nullable()->unique();
                $table->string('state', 20)->default('new')->index();
                // field → when it was last in step, and how it stands
                $table->text('fields')->nullable();
                $table->text('data')->nullable();
                $table->integer('tries')->default(0);
                $table->timestamps();
                $table->softDeletes();
            });
        }

        if (!$schema->hasTable('pallet_sync_logs')) {
            $schema->create('pallet_sync_logs', function (Blueprint $table) {
                $table->increments('id');
                $table->uuid('uuid')->unique();
                $table->uuid('company_uuid')->index();
                $table->uuid('map_uuid')->nullable()->index();
                $table->uuid('order_uuid')->nullable()->index();
                $table->string('order_id', 191)->nullable();
                $table->uuid('checkout_uuid')->nullable()->index();
                $table->uuid('sales_order_uuid')->nullable()->index();
                $table->string('event', 40)->index();
                $table->string('result', 40)->nullable();
                $table->text('data')->nullable();
                // a checkout's holds end then; empty once they were let go or became an order's
                $table->timestamp('expires_at')->nullable()->index();
                $table->timestamps();
                $table->softDeletes();
            });
        }

        if (!$schema->hasTable('pallet_sync_conflicts')) {
            $schema->create('pallet_sync_conflicts', function (Blueprint $table) {
                $table->increments('id');
                $table->uuid('uuid')->unique();
                $table->uuid('company_uuid')->index();
                $table->uuid('map_uuid')->nullable()->index();
                $table->uuid('order_uuid')->index();
                $table->string('order_id', 191)->nullable();
                $table->uuid('sales_order_uuid')->nullable()->index();
                $table->string('kind', 20);
                $table->text('data')->nullable();
                $table->string('status', 20)->default('open')->index();
                $table->string('resolution', 40)->nullable();
                $table->uuid('resolved_by_uuid')->nullable();
                $table->timestamp('resolved_at')->nullable();
                $table->timestamps();
                $table->softDeletes();
            });
        }
    }

    public function down(): void
    {
        $schema = Schema::connection(config('storefront.connection.db'));
        foreach (['pallet_sync_conflicts', 'pallet_sync_logs', 'pallet_order_syncs', 'pallet_store_maps'] as $table) {
            $schema->dropIfExists($table);
        }
    }
};
