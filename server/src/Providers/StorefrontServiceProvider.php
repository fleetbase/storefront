<?php

namespace Fleetbase\Storefront\Providers;

use Fleetbase\FleetOps\Providers\FleetOpsServiceProvider;
use Fleetbase\Providers\CoreServiceProvider;
use Fleetbase\Storefront\Support\AppReview;
use Fleetbase\Storefront\Support\OAuthScopes;
use Fleetbase\Storefront\Support\StorefrontSocket;
use Fleetbase\Support\SocketCluster\SocketChannelRegistry;

// These dependency guards are only reachable before Composer can load this provider.
// The test runtime necessarily has both parent providers loaded, so the throw paths cannot execute.
// @codeCoverageIgnoreStart
if (!class_exists(CoreServiceProvider::class)) {
    throw new \Exception('Storefront cannot be loaded without `fleetbase/core-api` installed!');
}

if (!class_exists(FleetOpsServiceProvider::class)) {
    throw new \Exception('Storefront cannot be loaded without `fleetbase/fleetops-api` installed!');
}
// @codeCoverageIgnoreEnd

/**
 * Storefront service provider.
 */
class StorefrontServiceProvider extends CoreServiceProvider
{
    /**
     * The observers registered with the service provider.
     *
     * @var array
     */
    public $observers = [
        \Fleetbase\Storefront\Models\Product::class   => \Fleetbase\Storefront\Observers\ProductObserver::class,
        \Fleetbase\Storefront\Models\Network::class   => \Fleetbase\Storefront\Observers\NetworkObserver::class,
        \Fleetbase\Storefront\Models\Catalog::class   => \Fleetbase\Storefront\Observers\CatalogObserver::class,
        \Fleetbase\Storefront\Models\FoodTruck::class => \Fleetbase\Storefront\Observers\FoodTruckObserver::class,
        \Fleetbase\Models\Company::class              => \Fleetbase\Storefront\Observers\CompanyObserver::class,
        \Fleetbase\Models\ChatMessage::class          => \Fleetbase\Storefront\Observers\ChatMessageObserver::class,
        \Fleetbase\Models\File::class                 => \Fleetbase\Storefront\Observers\FileObserver::class,
        \Fleetbase\FleetOps\Models\Order::class       => \Fleetbase\Storefront\Observers\OrderActivityObserver::class,
        // Product categories are core categories; catalog categories fire their own model events.
        \Fleetbase\Models\Category::class                   => \Fleetbase\Storefront\Observers\CategoryTreeObserver::class,
        \Fleetbase\Storefront\Models\CatalogCategory::class => \Fleetbase\Storefront\Observers\CategoryTreeObserver::class,
    ];

    /**
     * The middleware groups registered with the service provider.
     *
     * @var array
     */
    public $middleware = [
        'storefront.api' => [
            \Fleetbase\Storefront\Http\Middleware\SetStorefrontLocale::class,
            \Fleetbase\Storefront\Http\Middleware\ThrottleRequests::class,
            \Illuminate\Session\Middleware\StartSession::class,
            \Laravel\Sanctum\Http\Middleware\EnsureFrontendRequestsAreStateful::class,
            \Fleetbase\Storefront\Http\Middleware\SetStorefrontSession::class,
            \Fleetbase\Http\Middleware\ConvertStringBooleans::class,
            \Fleetbase\Http\Middleware\SetGlobalHeaders::class,
            \Illuminate\Routing\Middleware\SubstituteBindings::class,
            \Fleetbase\Http\Middleware\LogApiRequests::class,
        ],
    ];

    /**
     * The console commands registered with the service provider.
     *
     * @var array
     */
    public $commands = [
        \Fleetbase\Storefront\Console\Commands\NotifyStorefrontOrderNearby::class,
        \Fleetbase\Storefront\Console\Commands\SendOrderNotification::class,
        \Fleetbase\Storefront\Console\Commands\PurgeExpiredCarts::class,
        \Fleetbase\Storefront\Console\Commands\MigrateStripeSandboxCustomers::class,
        \Fleetbase\Storefront\Console\Commands\ReleasePromotionReservations::class,
        \Fleetbase\Storefront\Console\Commands\ReleaseInventoryReservations::class,
        \Fleetbase\Storefront\Console\Commands\CheckBalancePayments::class,
        \Fleetbase\Storefront\Console\Commands\RecoverPaidCheckouts::class,
        \Fleetbase\Storefront\Console\Commands\DispatchCampaigns::class,
        \Fleetbase\Storefront\Console\Commands\RotateStorefrontKey::class,
    ];

    /**
     * Register any application services.
     *
     * Within the register method, you should only bind things into the
     * service container. You should never attempt to register any event
     * listeners, routes, or any other piece of functionality within the
     * register method.
     *
     * More information on this can be found in the Laravel documentation:
     * https://laravel.com/docs/8.x/providers
     *
     * @return void
     */
    public function register()
    {
        $this->app->register(CoreServiceProvider::class);
        $this->app->register(FleetOpsServiceProvider::class);
    }

    /**
     * Bootstrap any package services.
     *
     * @return void
     *
     * @throws \Exception if the `fleetbase/core-api` package is not installed
     * @throws \Exception if the `fleetbase/fleetops-api` package is not installed
     */
    public function boot()
    {
        $this->registerCommands();
        // A run that outlasts its interval must not start another on top of it (runs pile up and
        // starve the server). The lock expires after a few minutes so a crashed run cannot block
        // its command for the default 24 hours.
        $this->scheduleCommands(function ($schedule) {
            $schedule->command('storefront:notify-order-nearby')->everyMinute()->withoutOverlapping(5)->storeOutputInDb();
            $schedule->command('storefront:purge-carts')->daily()->withoutOverlapping(60)->storeOutputInDb();
            $schedule->command('storefront:release-promotion-reservations')->everyFifteenMinutes()->withoutOverlapping(15)->storeOutputInDb();
            $schedule->command('storefront:release-inventory')->everyMinute()->withoutOverlapping(5)->storeOutputInDb();
            $schedule->command('storefront:check-balance-payments')->everyFiveMinutes()->withoutOverlapping(10)->storeOutputInDb();
            $schedule->command('storefront:recover-paid-checkouts')->everyFiveMinutes()->withoutOverlapping(15)->storeOutputInDb();
            $schedule->command('storefront:dispatch-campaigns')->everyMinute()->withoutOverlapping(5)->storeOutputInDb();
        });
        $this->registerObservers();
        $this->registerMiddleware();
        $this->registerExpansionsFrom(__DIR__ . '/../Expansions');
        $this->loadRoutesFrom(__DIR__ . '/../routes.php');
        $this->loadMigrationsFrom(__DIR__ . '/../../migrations');
        $this->loadTranslationsFrom(__DIR__ . '/../../resources/lang', 'storefront');
        $this->mergeConfigFrom(__DIR__ . '/../../config/database.connections.php', 'database.connections');
        $this->mergeConfigFrom(__DIR__ . '/../../config/storefront.php', 'storefront');
        $this->mergeConfigFrom(__DIR__ . '/../../config/api.php', 'storefront.api');
        $this->registerStorefrontSocketChannels();
        $this->registerAppReviewTypes();
        OAuthScopes::register();
        \Fleetbase\Storefront\Support\Pallet\Extension::register();
    }

    /**
     * Registers stores and networks with core-api's App Review access, so their owners can let
     * app store reviewers sign in to the store's app without a texted code.
     */
    public function registerAppReviewTypes(): void
    {
        if (class_exists(\Fleetbase\Support\AppReview::class)) {
            AppReview::register();
        }
    }

    /**
     * Registers the realtime channel prefixes storefront owns (`storefront`, `checkout`)
     * with core-api's socket channel registry, so the socket server can authorize them.
     */
    public function registerStorefrontSocketChannels(): void
    {
        StorefrontSocket::registerChannels($this->app->make(SocketChannelRegistry::class));
    }
}
