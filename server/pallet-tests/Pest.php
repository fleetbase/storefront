<?php

// this lane is not in Storefront's autoload: its own test case is loaded here
require_once __DIR__ . '/TestCase.php';

use Fleetbase\Storefront\PalletTests\TestCase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/*
 * Storefront beside Pallet. This directory is its own lane (phpunit.pallet.xml.dist), run only where Pallet is
 * installed next to Storefront; Storefront's own suite (server/tests) proves Storefront works without Pallet.
 */
uses(TestCase::class)->beforeEach(function () {
    peopleTables();
    DB::table('permissions')->delete();
})->in(__DIR__);

/** The host's tables about people and what they may do, which the test database does not carry. */
function peopleTables(): void
{
    Schema::hasColumn('users', 'type') || Schema::table('users', fn ($table) => $table->string('type')->nullable());
    $tables = [
        'company_users'         => ['uuid', 'company_uuid', 'user_uuid', 'status'],
        'roles'                 => ['company_uuid', 'name', 'guard_name', 'description', 'service'],
        'permissions'           => ['name', 'guard_name', 'service'],
        'policies'              => ['_key', 'company_uuid', 'name', 'guard_name', 'description', 'service'],
        'model_has_roles'       => ['role_id', 'model_type', 'model_uuid', 'model_id'],
        'model_has_permissions' => ['permission_id', 'model_type', 'model_uuid', 'model_id'],
        'model_has_policies'    => ['policy_id', 'model_type', 'model_uuid', 'model_id'],
        'role_has_permissions'  => ['permission_id', 'role_id'],
    ];
    foreach ($tables as $name => $columns) {
        if (Schema::hasTable($name)) {
            continue;
        }
        Schema::create($name, function ($table) use ($name, $columns) {
            match (true) {
                in_array($name, ['roles', 'permissions', 'policies']) => $table->string('id')->primary(),
                $name === 'company_users'                             => $table->increments('id'),
                default                                               => null,
            };
            foreach ($columns as $column) {
                $table->string($column)->nullable();
            }
            $table->timestamps();
            $table->softDeletes();
        });
    }
}

/** Give people a permission, written `pallet approve purchase-order` or `storefront update store`, on their place in the organization. */
function allow(string $permission, string ...$people): void
{
    peopleTables();
    // Pallet's own are written without their extension, as in Pallet's suite: `view sales-order`
    if (!str_starts_with($permission, 'pallet ') && !str_starts_with($permission, 'storefront ')) {
        $permission = "pallet {$permission}";
    }
    $service = strtok($permission, ' ');
    foreach (["{$service} *", $permission] as $name) {
        DB::table('permissions')->where('name', $name)->exists() || DB::table('permissions')->insert(['id' => (string) Str::uuid(), 'name' => $name, 'guard_name' => 'sanctum', 'service' => $service, 'created_at' => now()]);
    }
    $id = DB::table('permissions')->where('name', $permission)->value('id');
    foreach ($people as $person) {
        $link = DB::table('company_users')->where('user_uuid', $person)->value('uuid');
        DB::table('model_has_permissions')->insert(['permission_id' => $id, 'model_type' => Fleetbase\Models\CompanyUser::class, 'model_uuid' => $link, 'model_id' => $link, 'created_at' => now()]);
    }
}
