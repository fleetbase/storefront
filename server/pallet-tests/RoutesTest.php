<?php

use Fleetbase\Storefront\Support\Pallet\Extension;
use Illuminate\Support\Facades\Route;

/*
 * Storefront's routes beside Pallet: the product links, the order sync and the stock of a store are registered only
 * here. server/tests/Unit/Routes/StorefrontRoutesTest.php checks that none of them is there without Pallet.
 */

/** Keeps what a route file registers, with the prefixes, middleware and namespaces of the groups around it. */
class PalletLaneRouteRecorder
{
    public array $routes = [];

    private array $stack = [];

    private array $pending = [];

    public function prefix(string $prefix): self
    {
        $this->pending['prefix'] = $prefix;

        return $this;
    }

    public function namespace(string $namespace): self
    {
        $this->pending['namespace'] = $namespace;

        return $this;
    }

    public function middleware(string|array $middleware): self
    {
        $this->pending['middleware'] = (array) $middleware;

        return $this;
    }

    public function group(array|Closure $attributes, ?Closure $callback = null): self
    {
        $this->stack[]  = ($callback ? $attributes : []) + $this->pending;
        $this->pending  = [];
        ($callback ?? $attributes)($this);
        array_pop($this->stack);

        return $this;
    }

    public function fleetbaseRoutes(string $resource, ?Closure $callback = null): self
    {
        $callback && $callback($this, fn (string $action): string => $resource . ':' . $action);

        return $this;
    }

    public function match(array $methods, string $uri, mixed $action): self
    {
        foreach ($methods as $method) {
            $this->__call(strtolower($method), [$uri, $action]);
        }

        return $this;
    }

    public function __call(string $method, array $arguments): self
    {
        [$uri, $action] = $arguments;
        $path           = collect($this->stack)->pluck('prefix')->push($uri)->filter(fn ($part) => $part !== null && $part !== '' && $part !== '/')->map(fn ($part) => trim($part, '/'))->implode('/');
        $this->routes[] = [
            'method'     => strtoupper($method),
            'uri'        => $path,
            'action'     => $action,
            'namespace'  => collect($this->stack)->pluck('namespace')->filter()->last(),
            'middleware' => collect($this->stack)->pluck('middleware')->filter()->flatten()->values()->all(),
        ];

        return $this;
    }
}

test('beside Pallet, Storefront registers its product links, order sync and store stock routes', function () {
    $router = new PalletLaneRouteRecorder();
    app()->instance('router', $router);
    Route::clearResolvedInstance('router');

    require dirname(__DIR__) . '/src/routes.php';

    $pallet = collect($router->routes)->filter(fn ($route) => is_string($route['action']) && str_contains($route['action'], 'Pallet\\') || str_starts_with($route['uri'], 'pallet/'));
    $stock  = $pallet->filter(fn ($route) => str_starts_with($route['uri'], 'pallet/int/v1/storefront/'));
    expect(Extension::installed())->toBeTrue()
        ->and($pallet)->toHaveCount(35)
        ->and($pallet->where('action', 'Pallet\ProductLinkController@link')->first())->toMatchArray(['method' => 'POST', 'uri' => 'storefront/int/v1/pallet/products/{id}/link'])
        ->and($pallet->where('action', 'Pallet\OrderSyncController@resolve')->first()['uri'])->toBe('storefront/int/v1/pallet/sync/conflicts/{id}/resolve')
        ->and($stock)->toHaveCount(14)
        ->and($stock->firstWhere('action', 'InventoryController@reserveBatch'))->toMatchArray(['method' => 'POST', 'uri' => 'pallet/int/v1/storefront/inventory/reserve-batch', 'namespace' => 'Fleetbase\Storefront\Http\Controllers\Pallet', 'middleware' => ['fleetbase.protected', Fleetbase\Pallet\Http\Middleware\RequirePermission::class]]);
});

/** Storefront as it is where Pallet is not installed: register() asks installed() late, so this one says no. */
class PalletLaneWithoutPallet extends Extension
{
    public static function installed(): bool
    {
        return false;
    }
}

test('where Pallet is not installed, Storefront plugs nothing into it', function () {
    Fleetbase\Pallet\Support\Extensions::forget();
    PalletLaneWithoutPallet::register();
    expect(Fleetbase\Pallet\Support\Extensions::all(Fleetbase\Pallet\Support\Extensions::PRODUCT_META))->toBe([]);

    Extension::register();
    expect(Fleetbase\Pallet\Support\Extensions::all(Fleetbase\Pallet\Support\Extensions::PRODUCT_META))->toBe(['storefront' => Extension::META]);
});
