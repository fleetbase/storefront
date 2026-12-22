<?php

use Illuminate\Support\Facades\Route;

class StorefrontRouteRecorder
{
    public array $routes = [];

    public function prefix(string $prefix): self
    {
        return $this;
    }

    public function namespace(string $namespace): self
    {
        return $this;
    }

    public function middleware(string|array $middleware): self
    {
        return $this;
    }

    public function group(array|Closure $attributes, ?Closure $callback = null): self
    {
        ($callback ?? $attributes)($this);

        return $this;
    }

    public function get(string $uri, mixed $action): self
    {
        return $this->record('GET', $uri, $action);
    }

    public function post(string $uri, mixed $action): self
    {
        return $this->record('POST', $uri, $action);
    }

    public function put(string $uri, mixed $action): self
    {
        return $this->record('PUT', $uri, $action);
    }

    public function patch(string $uri, mixed $action): self
    {
        return $this->record('PATCH', $uri, $action);
    }

    public function delete(string $uri, mixed $action): self
    {
        return $this->record('DELETE', $uri, $action);
    }

    public function match(array $methods, string $uri, mixed $action): self
    {
        foreach ($methods as $method) {
            $this->record(strtoupper($method), $uri, $action);
        }

        return $this;
    }

    public function fleetbaseRoutes(string $resource, ?Closure $callback = null): self
    {
        $this->routes[] = ['FLEETBASE', $resource, null];

        if ($callback) {
            $callback($this, fn (string $action): string => $resource . ':' . $action);
        }

        return $this;
    }

    private function record(string $method, string $uri, mixed $action): self
    {
        $this->routes[] = [$method, $uri, $action];

        return $this;
    }
}

test('storefront route file registers public consumable and internal API contracts', function () {
    $router = new StorefrontRouteRecorder();
    app()->instance('router', $router);
    Route::clearResolvedInstance('router');

    require dirname(__DIR__, 3) . '/src/routes.php';

    expect($router->routes)->toContain(
        ['GET', 'about', 'StoreController@about'],
        ['POST', '/', 'ProductController@create'],
        ['POST', 'receipt', 'OrderController@getReceipt'],
        ['GET', '{id}/activity-flow', 'OrderController@getActivityFlow'],
        ['POST', 'socket-token', 'CustomerController@socketToken'],
        ['POST', 'send-push-notification', 'ActionController@sendPushNotification'],
        ['FLEETBASE', 'orders', null],
        ['FLEETBASE', 'products', null],
        ['GET', '/', 'MetricsController@all'],
        ['GET', '{id}/chat', 'OrderChatController@show'],
        ['GET', '{id}/chat/messages', 'OrderChatController@messages'],
        ['POST', '{id}/chat/messages', 'OrderChatController@send'],
        ['POST', '{id}/chat/read', 'OrderChatController@read'],
        ['GET', 'eligibility', 'ReviewController@eligibility'],
        ['DELETE', '{id}', 'ReviewController@delete'],
        ['FLEETBASE', 'stores', null],
        ['POST', '{id}/rotate-key', 'stores:rotateKey'],
        ['POST', '{id}/rotate-key', 'networks:rotateKey'],
    )->and($router->routes)->not->toContain(['DELETE', '{id}', 'ReviewController@find'])->and(count($router->routes))->toBeGreaterThan(50);
});

test('without Pallet, Storefront registers none of its Pallet routes and plugs nothing into Pallet', function () {
    // Storefront and Pallet each work without the other: this suite runs where Pallet is not installed
    expect(class_exists(Fleetbase\Pallet\Support\Extensions::class))->toBeFalse()
        ->and(Fleetbase\Storefront\Support\Pallet\Extension::installed())->toBeFalse();
    Fleetbase\Storefront\Support\Pallet\Extension::register();

    $router = new StorefrontRouteRecorder();
    app()->instance('router', $router);
    Route::clearResolvedInstance('router');

    require dirname(__DIR__, 3) . '/src/routes.php';

    $pallet = array_filter($router->routes, fn ($route) => is_string($route[2]) && str_contains($route[2], 'Pallet\\') || str_contains((string) $route[1], 'pallet') || str_contains((string) $route[1], 'inventory/'));
    expect($pallet)->toBe([])->and($router->routes)->toContain(['GET', 'about', 'StoreController@about'])->and(count($router->routes))->toBeGreaterThan(50);
});
