<?php

use Fleetbase\FleetOps\Providers\FleetOpsServiceProvider;
use Fleetbase\Providers\CoreServiceProvider;
use Fleetbase\Storefront\Providers\StorefrontServiceProvider;

test('storefront provider registers its required Fleetbase providers', function () {
    $app = new class extends Fleetbase\TestSupport\ApplicationContainer {
        public array $registered = [];

        public function register($provider, $force = false)
        {
            $this->registered[] = $provider;

            return $provider;
        }
    };
    $provider = new StorefrontServiceProvider($app);

    $provider->register();

    expect($app->registered)->toBe([
        CoreServiceProvider::class,
        FleetOpsServiceProvider::class,
    ]);
});

test('storefront provider boot wires commands schedules observers middleware and package files', function () {
    $provider = new class(new Fleetbase\TestSupport\ApplicationContainer()) extends StorefrontServiceProvider {
        public array $calls         = [];
        public array $overlapGuards = [];

        public function registerCommands(): void
        {
            $this->calls[] = 'commands';
        }

        public function scheduleCommands(?callable $callback = null): void
        {
            $this->calls[] = 'schedule';
            $schedule      = new class {
                public array $commands = [];

                public function command(string $command): self
                {
                    $this->commands[] = $command;

                    return $this;
                }

                public function everyMinute(): self
                {
                    return $this;
                }

                public function daily(): self
                {
                    return $this;
                }

                public function everyFifteenMinutes(): self
                {
                    return $this;
                }

                public function everyFiveMinutes(): self
                {
                    return $this;
                }

                public array $guards = [];

                public function withoutOverlapping(int $expiresAt = 1440): self
                {
                    $this->guards[end($this->commands)] = $expiresAt;

                    return $this;
                }

                public function storeOutputInDb(): self
                {
                    return $this;
                }
            };
            $callback($schedule);
            $this->calls         = [...$this->calls, ...$schedule->commands];
            $this->overlapGuards = $schedule->guards;
        }

        public function registerObservers(): void
        {
            $this->calls[] = 'observers';
        }

        public function registerMiddleware(): void
        {
            $this->calls[] = 'middleware';
        }

        public function registerExpansionsFrom($from = null, $namespace = null): void
        {
            $this->calls[] = 'expansions';
        }

        protected function loadRoutesFrom($path)
        {
            $this->calls[] = 'routes';
        }

        protected function loadMigrationsFrom($paths)
        {
            $this->calls[] = 'migrations';
        }

        protected function mergeConfigFrom($path, $key)
        {
            $this->calls[] = $key;
        }

        public function registerStorefrontSocketChannels(): void
        {
            $this->calls[] = 'socket-channels';
        }
    };

    $provider->boot();

    expect($provider->calls)->toBe([
        'commands',
        'schedule',
        'storefront:notify-order-nearby',
        'storefront:purge-carts',
        'storefront:release-promotion-reservations',
        'storefront:release-inventory',
        'storefront:check-balance-payments',
        'storefront:dispatch-campaigns',
        'observers',
        'middleware',
        'expansions',
        'routes',
        'migrations',
        'database.connections',
        'storefront',
        'storefront.api',
        'socket-channels',
    ]);

    // Recovering paid checkouts creates orders, so a person runs it.
    expect($provider->commands)->toContain(Fleetbase\Storefront\Console\Commands\RecoverPaidCheckouts::class)
        ->and($provider->calls)->not->toContain('storefront:recover-paid-checkouts');

    // Every scheduled command skips a run while the last one is still going, with a lock that
    // expires in minutes, not the default day.
    expect($provider->overlapGuards)->toBe([
        'storefront:notify-order-nearby'             => 5,
        'storefront:purge-carts'                     => 60,
        'storefront:release-promotion-reservations'  => 15,
        'storefront:release-inventory'               => 5,
        'storefront:check-balance-payments'          => 10,
        'storefront:dispatch-campaigns'              => 5,
    ]);
});

test('storefront provider registers its socket channel resolvers with the core registry', function () {
    $app      = new Fleetbase\TestSupport\ApplicationContainer();
    $registry = new Fleetbase\Support\SocketCluster\SocketChannelRegistry();
    $app->instance(Fleetbase\Support\SocketCluster\SocketChannelRegistry::class, $registry);

    (new StorefrontServiceProvider($app))->registerStorefrontSocketChannels();

    expect($registry->resolve('storefront'))->toBeInstanceOf(Closure::class)
        ->and($registry->resolve('checkout'))->toBeInstanceOf(Closure::class);
});
