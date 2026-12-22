<?php

namespace Fleetbase\Storefront\PalletTests;

use Composer\InstalledVersions;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Orchestra\Testbench\TestCase as TestbenchTestCase;

/**
 * Storefront beside Pallet: a Testbench application on SQLite with Pallet's schema migrated, for the tests of
 * what Storefront adds to Pallet when both are installed (server/src/Support/Pallet, its controllers and routes).
 *
 * This lane runs only where Pallet is installed next to Storefront — CI installs it for tests alone, Storefront
 * itself never requires it. Its harness follows Pallet's own TestCase: every connection Storefront, FleetOps and
 * the core name is one SQLite file, Pallet's migrations run on it, and the core tables they touch are shims.
 */
abstract class TestCase extends TestbenchTestCase
{
    private static bool $freshDatabasePrepared = false;

    protected function getPackageProviders($app): array
    {
        return [
            \Spatie\ResponseCache\ResponseCacheServiceProvider::class,
            \Spatie\Activitylog\ActivitylogServiceProvider::class,
        ];
    }

    protected function defineEnvironment($app): void
    {
        $file = sys_get_temp_dir() . '/storefront-pallet-test-' . getmypid() . '.sqlite';
        if (!self::$freshDatabasePrepared) {
            @unlink($file);
            self::$freshDatabasePrepared = true;
        }
        file_exists($file) || touch($file);

        $sqlite = ['driver' => 'sqlite', 'database' => $file, 'prefix' => '', 'foreign_key_constraints' => false];
        // the models pin these names; one name is one PDO handle, so all of them are the default's
        $app['config']->set('database.default', 'mysql');
        foreach (['mysql', 'testing', 'fleetbase', 'fleetops', 'storefront'] as $name) {
            $app['config']->set("database.connections.{$name}", $sqlite);
        }
        $app['config']->set('storefront.connection.db', 'mysql');

        $permissionPath = InstalledVersions::getInstallPath('spatie/laravel-permission');
        $app['config']->set('permission', require $permissionPath . '/config/permission.php');
        $app['config']->set('permission.models', ['permission' => \Fleetbase\Models\Permission::class, 'role' => \Fleetbase\Models\Role::class]);
        $app['config']->set('responsecache.enabled', false);
        $app['config']->set('activitylog.enabled', false);
    }

    protected function defineDatabaseMigrations(): void
    {
        self::registerCoreExpansions();
        if (!Blueprint::hasMacro('polygon')) {
            Blueprint::macro('polygon', fn (string $column) => $this->geometry($column, 'polygon'));
        }
        $pdo = DB::connection()->getPdo();
        foreach (['ST_GeomFromText', 'ST_PointFromText', 'ST_AsText'] as $name) {
            $pdo->sqliteCreateFunction($name, fn ($text = null) => $text, -1);
        }
        $this->createCoreTableShims();
        $this->loadMigrationsFrom(InstalledVersions::getInstallPath('fleetbase/pallet-api') . '/server/migrations');
    }

    /** The core's class expansions (Str::humanize, the fleetbaseRoutes macro …), as CoreServiceProvider applies them. */
    public static function registerCoreExpansions(): void
    {
        static $registered = false;
        if ($registered) {
            return;
        }
        $registered = true;

        foreach (glob(InstalledVersions::getInstallPath('fleetbase/core-api') . '/src/Expansions/*.php') as $file) {
            $class = 'Fleetbase\\Expansions\\' . basename($file, '.php');
            if (!class_exists($class)) {
                continue;
            }
            $target = $class::target();
            if (!is_string($target) || !class_exists($target)) {
                continue;
            }
            try {
                $target::expand(new $class());
            } catch (\Throwable) {
                try {
                    $target::mixin(new $class());
                } catch (\Throwable) {
                }
            }
        }
    }

    /** Core tables Pallet's and Storefront's code reads, which only the core's MySQL migrations create. */
    private function createCoreTableShims(): void
    {
        $tables = [
            'companies'           => ['uuid', 'public_id', 'currency', 'name', 'owner_uuid', 'timezone', 'options', 'meta'],
            'users'               => ['uuid', 'public_id', 'company_uuid', 'name', 'email', 'phone', 'type', 'meta'],
            'places'              => ['uuid', 'public_id', 'company_uuid', 'created_by_uuid', 'owner_uuid', 'owner_type', '_key', 'name', 'type', 'street1', 'street2', 'phone', 'city', 'province', 'postal_code', 'country', 'neighborhood', 'district', 'building', 'security_access_code', 'location', 'meta'],
            'files'               => ['uuid', 'public_id', 'slug', 'company_uuid', 'uploader_uuid', 'subject_uuid', 'subject_type', 'disk', 'path', 'bucket', 'folder', 'etag', 'original_filename', 'type', 'content_type', 'file_size', 'meta'],
            'settings'            => ['key', 'value'],
            'contacts'            => ['uuid', 'public_id', 'company_uuid', 'user_uuid', 'photo_uuid', 'place_uuid', 'internal_id', '_key', 'name', 'title', 'email', 'phone', 'type', 'slug', 'meta'],
            'vendors'             => ['uuid', 'public_id', 'internal_id', '_key', 'company_uuid', 'connect_company_uuid', 'place_uuid', 'type_uuid', 'logo_uuid', 'name', 'slug', 'email', 'phone', 'website_url', 'country', 'business_id', 'type', 'status', 'callbacks', 'notes', 'meta'],
            'categories'          => ['uuid', 'public_id', 'company_uuid', 'name', 'parent_uuid', 'owner_uuid', 'owner_type', 'icon_file_uuid', 'internal_id', 'for', 'slug', 'icon', 'icon_color', 'description', 'translations', 'tags', 'meta', 'core_category', 'order'],
            'custom_fields'       => ['uuid', 'public_id', 'company_uuid', 'category_uuid', 'subject_uuid', 'subject_type', 'name', 'label', 'type', 'for', 'component', 'options', 'default_value', 'validation_rules', 'meta', 'description', 'help_text', 'required', 'editable', 'order'],
            'custom_field_values' => ['uuid', 'public_id', 'company_uuid', 'custom_field_uuid', 'subject_uuid', 'subject_type', 'value_type', 'value'],
            'directives'          => ['uuid', 'permission_uuid', 'subject_uuid', 'subject_type', 'key', 'value'],
        ];
        foreach ($tables as $name => $columns) {
            if (Schema::hasTable($name)) {
                continue;
            }
            Schema::create($name, function ($table) use ($name, $columns) {
                $table->increments('id');
                foreach ($columns as $column) {
                    $name === 'settings' && $column === 'key' ? $table->string($column)->nullable()->unique() : $table->text($column)->nullable();
                }
                $name === 'settings' || $table->timestamps();
                $name === 'settings' || $table->softDeletes();
            });
        }
    }
}
