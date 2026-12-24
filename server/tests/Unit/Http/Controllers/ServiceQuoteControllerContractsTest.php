<?php

use Fleetbase\Storefront\Http\Controllers\v1\ServiceQuoteController;
use Fleetbase\Storefront\Http\Requests\GetServiceQuoteFromCart;
use Illuminate\Database\Eloquent\Model;

class ServiceQuoteProviderControllerStub extends ServiceQuoteController
{
    public static array $serviceRates = [];

    protected function getDrivingMatrix(Fleetbase\FleetOps\Models\Place $origin, Fleetbase\FleetOps\Models\Place $destination): object
    {
        return (object) ['distance' => 1200, 'time' => 300];
    }

    protected function getNetworkDistanceMatrix($origins, Fleetbase\FleetOps\Models\Place $destination): object
    {
        return (object) ['distance' => 2400, 'time' => 600];
    }

    protected function getServiceRates(Fleetbase\FleetOps\Models\Place $destination, string $orderConfigKey, ?string $currency)
    {
        return static::$serviceRates;
    }
}

class ServiceRateQuoteStub extends Fleetbase\FleetOps\Models\ServiceRate
{
    public int $quotedAmount      = 0;
    public array $quotedEntities  = [];
    public array $quotedWaypoints = [];

    public function quoteFromPreliminaryData($entities = [], $waypoints = [], ?int $totalDistance = 0, ?int $totalTime = 0, ?bool $isCashOnDelivery = false, ?int $endpointCount = null)
    {
        $this->quotedEntities  = collect($entities)->all();
        $this->quotedWaypoints = $waypoints;

        return [
            $this->quotedAmount,
            collect([
                [
                    'amount'   => $this->quotedAmount,
                    'currency' => $this->currency,
                    'details'  => 'Delivery charge',
                    'code'     => 'delivery_fee',
                ],
            ]),
        ];
    }
}

function createServiceQuoteLookupSchema(): void
{
    Fleetbase\FleetOps\Models\Entity::expand(
        'fromStorefrontProduct',
        Fleetbase\Storefront\Expansions\EntityExpansion::fromStorefrontProduct()
    );

    $connection = Model::getConnectionResolver()->connection('mysql');
    $schema     = $connection->getSchemaBuilder();

    foreach (['network_stores', 'networks', 'places', 'store_locations', 'stores', 'vehicles', 'food_trucks', 'products', 'files', 'carts', 'service_quote_items', 'service_quotes', 'service_rates'] as $table) {
        $schema->dropIfExists($table);
    }

    $schema->create('places', function ($table) {
        $table->increments('id');
        $table->string('uuid')->nullable();
        $table->string('public_id')->nullable();
        $table->string('company_uuid')->nullable();
        $table->text('location')->nullable();
        $table->timestamps();
        $table->timestamp('deleted_at')->nullable();
    });
    $schema->create('store_locations', function ($table) {
        $table->increments('id');
        $table->string('uuid')->nullable();
        $table->string('public_id')->nullable();
        $table->string('store_uuid')->nullable();
        $table->string('place_uuid')->nullable();
        $table->timestamp('deleted_at')->nullable();
    });
    $schema->create('stores', function ($table) {
        $table->increments('id');
        $table->string('uuid')->nullable();
        $table->string('public_id')->nullable();
        $table->string('company_uuid')->nullable();
        $table->string('name')->nullable();
        $table->text('options')->nullable();
        $table->timestamp('deleted_at')->nullable();
    });
    $schema->create('networks', function ($table) {
        $table->increments('id');
        $table->string('uuid')->nullable();
        $table->string('public_id')->nullable();
        $table->string('company_uuid')->nullable();
        $table->string('name')->nullable();
        $table->timestamp('deleted_at')->nullable();
    });
    $schema->create('network_stores', function ($table) {
        $table->increments('id');
        $table->string('uuid')->nullable();
        $table->string('network_uuid')->nullable();
        $table->string('store_uuid')->nullable();
        $table->string('status')->default('active');
        $table->timestamps();
        $table->timestamp('deleted_at')->nullable();
    });
    $schema->create('vehicles', function ($table) {
        $table->increments('id');
        $table->string('uuid')->nullable();
        $table->string('public_id')->nullable();
        $table->timestamp('deleted_at')->nullable();
    });
    $schema->create('food_trucks', function ($table) {
        $table->increments('id');
        $table->string('uuid')->nullable();
        $table->string('public_id')->nullable();
        $table->string('vehicle_uuid')->nullable();
        $table->timestamp('deleted_at')->nullable();
    });
    $schema->create('products', function ($table) {
        $table->increments('id');
        $table->string('uuid')->nullable();
        $table->string('public_id')->nullable();
        $table->string('company_uuid')->nullable();
        $table->string('primary_image_uuid')->nullable();
        $table->string('name')->nullable();
        $table->text('description')->nullable();
        $table->string('currency')->nullable();
        $table->string('sku')->nullable();
        $table->integer('price')->nullable();
        $table->integer('sale_price')->nullable();
        $table->boolean('is_available')->default(true);
        $table->string('status')->nullable();
        $table->timestamp('deleted_at')->nullable();
    });
    $schema->create('files', function ($table) {
        $table->increments('id');
        $table->string('uuid')->nullable();
        $table->string('subject_uuid')->nullable();
        $table->string('subject_type')->nullable();
        $table->timestamp('deleted_at')->nullable();
    });
    $schema->create('carts', function ($table) {
        $table->increments('id');
        $table->string('uuid')->nullable();
        $table->string('public_id')->nullable();
        $table->string('company_uuid')->nullable();
        $table->string('user_uuid')->nullable();
        $table->string('checkout_uuid')->nullable();
        $table->string('status')->nullable();
        $table->string('customer_id')->nullable();
        $table->string('unique_identifier')->nullable();
        $table->string('currency')->nullable();
        $table->string('discount_code')->nullable();
        $table->text('items')->nullable();
        $table->text('events')->nullable();
        $table->timestamp('expires_at')->nullable();
        $table->timestamps();
        $table->timestamp('deleted_at')->nullable();
    });
    $schema->create('service_quotes', function ($table) {
        $table->increments('id');
        $table->string('uuid')->nullable();
        $table->string('public_id')->nullable();
        $table->string('request_id')->nullable();
        $table->string('company_uuid')->nullable();
        $table->string('service_rate_uuid')->nullable();
        $table->string('payload_uuid')->nullable();
        $table->integer('amount')->nullable();
        $table->string('currency')->nullable();
        $table->text('meta')->nullable();
        $table->timestamp('expired_at')->nullable();
        $table->timestamps();
        $table->softDeletes();
    });
    $schema->create('service_quote_items', function ($table) {
        $table->increments('id');
        $table->string('uuid')->nullable();
        $table->string('service_quote_uuid')->nullable();
        $table->integer('amount')->nullable();
        $table->string('currency')->nullable();
        $table->string('details')->nullable();
        $table->string('code')->nullable();
        $table->timestamps();
        $table->softDeletes();
    });
    $schema->create('service_rates', function ($table) {
        $table->increments('id');
        $table->string('uuid')->nullable();
        $table->string('company_uuid')->nullable();
        $table->string('service_type')->nullable();
        $table->string('currency')->nullable();
        $table->timestamp('deleted_at')->nullable();
    });
}

/** A place location as MySQL returns it: SRID then little-endian WKB (x = longitude). */
function serviceQuotePointWkb(float $latitude, float $longitude): string
{
    return pack('L', 0) . pack('CLdd', 1, 1, $longitude, $latitude);
}

/** A product the cart lines below can order, so the quote's availability check passes. */
function seedServiceQuoteProduct(): void
{
    Model::getConnectionResolver()->connection('mysql')->table('products')->insert([
        'uuid'         => 'product_uuid',
        'public_id'    => 'product_public',
        'company_uuid' => 'company_uuid',
        'name'         => 'Coffee',
        'currency'     => 'USD',
        'price'        => 900,
    ]);
}

function seedServiceQuoteMarketplace(string $storeUuid = 'store_uuid', string $storePublicId = 'store_public'): void
{
    $connection = Model::getConnectionResolver()->connection('mysql');

    $connection->table('stores')->updateOrInsert(
        ['uuid' => $storeUuid],
        ['public_id' => $storePublicId, 'name' => 'Marketplace Store', 'options' => '{}']
    );
    $connection->table('networks')->updateOrInsert(
        ['uuid' => 'network_uuid'],
        ['public_id' => 'network_public', 'name' => 'Marketplace Network']
    );
    $connection->table('network_stores')->updateOrInsert(
        ['network_uuid' => 'network_uuid', 'store_uuid' => $storeUuid],
        ['uuid' => 'network_store_' . $storeUuid, 'created_at' => now(), 'updated_at' => now()]
    );

    session(['storefront_network' => 'network_uuid']);
}

test('service quote place lookup resolves tenant places and rejects missing typed resources', function () {
    createServiceQuoteLookupSchema();
    $connection = Model::getConnectionResolver()->connection('mysql');
    $connection->table('places')->insert([
        'uuid'         => 'place_uuid',
        'public_id'    => 'place_public',
        'company_uuid' => 'company_uuid',
    ]);
    $connection->table('store_locations')->insert([
        'uuid'       => 'location_uuid',
        'public_id'  => 'store_location_public',
        'store_uuid' => 'store_uuid',
        'place_uuid' => 'place_uuid',
    ]);
    session([
        'company'          => 'company_uuid',
        'storefront_store' => 'store_uuid',
    ]);
    app()->instance('geocoder', new class {
        public function reverse(float $latitude, float $longitude): self
        {
            return $this;
        }

        public function get(): Illuminate\Support\Collection
        {
            return collect();
        }
    });
    Geocoder\Laravel\Facades\Geocoder::clearResolvedInstance('geocoder');
    $connection->getPdo()->sqliteCreateFunction('ST_GeomFromText', fn (string $wkt) => $wkt, 3);
    $controller  = new ServiceQuoteController();
    $coordinates = $controller->getPlaceFromId('47.918,106.917');

    expect($controller->getPlaceFromId('place_public')?->uuid)->toBe('place_uuid')
        ->and($controller->getPlaceFromId(['place_public'])?->uuid)->toBe('place_uuid')
        ->and($controller->getPlaceFromId('store_location_public')?->uuid)->toBe('place_uuid')
        ->and($controller->getPlaceFromId('store_location_missing'))->toBeNull()
        ->and($controller->getPlaceFromId('vehicle_missing'))->toBeNull()
        ->and($controller->getPlaceFromId('food_truck_missing'))->toBeNull()
        ->and($coordinates)->toBeInstanceOf(Fleetbase\FleetOps\Models\Place::class)
        ->and($coordinates->company_uuid)->toBe('company_uuid')
        ->and($controller->getPlaceFromId('unknown_place'))->toBeNull();
});

test('service quote from cart validates delivery endpoints before rate resolution', function () {
    createServiceQuoteLookupSchema();
    $connection = Model::getConnectionResolver()->connection('mysql');
    $connection->table('places')->insert([
        'uuid'         => 'origin_uuid',
        'public_id'    => 'place_origin',
        'company_uuid' => 'company_uuid',
    ]);
    session([
        'company'             => 'company_uuid',
        'storefront_key'      => 'store_public',
        'storefront_currency' => 'USD',
    ]);
    $controller = new ServiceQuoteController();

    $missingOrigin = $controller->fromCart(GetServiceQuoteFromCart::create('/quote', 'POST', [
        'origin'      => 'place_missing',
        'destination' => 'place_missing',
        'cart'        => 'browser-cart',
    ]));
    $missingDestination = $controller->fromCart(GetServiceQuoteFromCart::create('/quote', 'POST', [
        'origin'      => 'place_origin',
        'destination' => 'place_missing',
        'cart'        => 'browser-cart',
    ]));

    expect($missingOrigin->getData(true))->toBe(['error' => 'No delivery origin!'])
        ->and($missingDestination->getData(true))->toBe(['error' => 'No delivery destination!']);
});

test('network service quote requires a delivery destination', function () {
    createServiceQuoteLookupSchema();
    session([
        'company'             => 'company_uuid',
        'storefront_key'      => 'network_public',
        'storefront_currency' => 'USD',
    ]);

    $controller = new ServiceQuoteController();
    $response   = $controller->fromCartForNetwork(
        GetServiceQuoteFromCart::create('/quote', 'POST', [
            'destination' => 'place_missing',
            'cart'        => 'network-cart',
        ])
    );
    $routedResponse = $controller->fromCart(
        GetServiceQuoteFromCart::create('/quote', 'POST', [
            'destination' => 'place_missing',
            'cart'        => 'network-cart',
        ])
    );

    expect($response->getData(true))->toBe(['error' => 'No delivery destination!'])
        ->and($routedResponse->getData(true))->toBe(['error' => 'No delivery destination!']);
});

test('network service quote derives origins from explicit and default store locations', function () {
    createServiceQuoteLookupSchema();
    $connection = Model::getConnectionResolver()->connection('mysql');
    $connection->table('places')->insert([
        'uuid'      => 'origin_uuid',
        'public_id' => 'place_origin',
    ]);
    $connection->table('stores')->insert([
        'uuid'      => 'store_uuid',
        'public_id' => 'store_public',
        'name'      => 'Corner Store',
        'options'   => '{}',
    ]);
    seedServiceQuoteMarketplace();
    seedServiceQuoteProduct();
    // the quote looks up the network's order flow before its rates
    $schema = $connection->getSchemaBuilder();
    $schema->dropIfExists('order_configs');
    $schema->create('order_configs', function ($table) {
        foreach (['uuid', 'public_id', 'company_uuid', 'namespace', 'key', 'name', 'deleted_at'] as $column) {
            $table->string($column)->nullable();
        }
    });
    $connection->table('order_configs')->insert([
        'uuid' => 'order_config_uuid', 'company_uuid' => 'company_uuid', 'namespace' => 'system:order-config:storefront', 'key' => 'storefront', 'name' => 'Storefront',
    ]);
    $connection->table('store_locations')->insert([
        [
            'uuid'       => 'location_uuid',
            'public_id'  => 'store_location_public',
            'store_uuid' => 'store_uuid',
            'place_uuid' => 'origin_uuid',
        ],
        [
            // exists, but its store is not in the marketplace
            'uuid'       => 'outside_location_uuid',
            'public_id'  => 'store_location_outside',
            'store_uuid' => 'store_outside_uuid',
            'place_uuid' => 'origin_uuid',
        ],
    ]);
    $connection->table('carts')->insert([
        [
            'uuid'              => 'explicit_cart_uuid',
            'public_id'         => 'explicit_cart_public',
            'company_uuid'      => 'company_uuid',
            'unique_identifier' => 'explicit-cart',
            'currency'          => 'USD',
            'items'             => json_encode([
                [
                    'product_id'        => 'product_public',
                    'store_id'          => 'store_public',
                    'store_location_id' => 'store_location_public',
                ],
            ]),
            'events'     => '[]',
            'expires_at' => now()->addHour(),
            'created_at' => now(),
            'updated_at' => now(),
        ],
        [
            'uuid'              => 'default_cart_uuid',
            'public_id'         => 'default_cart_public',
            'company_uuid'      => 'company_uuid',
            'unique_identifier' => 'default-cart',
            'currency'          => 'USD',
            'items'             => json_encode([
                [
                    'product_id'        => 'product_public',
                    'store_id'          => 'store_public',
                    'store_location_id' => null,
                ],
            ]),
            'events'     => '[]',
            'expires_at' => now()->addHour(),
            'created_at' => now(),
            'updated_at' => now(),
        ],
        [
            'uuid'              => 'missing_location_cart_uuid',
            'public_id'         => 'missing_location_cart_public',
            'company_uuid'      => 'company_uuid',
            'unique_identifier' => 'missing-location-cart',
            'currency'          => 'USD',
            'items'             => json_encode([
                [
                    'id'                => 'cart_item_missing',
                    'product_id'        => 'product_public',
                    'name'              => 'Coffee',
                    'store_id'          => 'store_public',
                    'store_location_id' => 'store_location_missing',
                ],
            ]),
            'events'     => '[]',
            'expires_at' => now()->addHour(),
            'created_at' => now(),
            'updated_at' => now(),
        ],
        [
            'uuid'              => 'outside_location_cart_uuid',
            'public_id'         => 'outside_location_cart_public',
            'company_uuid'      => 'company_uuid',
            'unique_identifier' => 'outside-location-cart',
            'currency'          => 'USD',
            'items'             => json_encode([
                [
                    'product_id'        => 'product_public',
                    'store_id'          => 'store_public',
                    'store_location_id' => 'store_location_outside',
                ],
            ]),
            'events'     => '[]',
            'expires_at' => now()->addHour(),
            'created_at' => now(),
            'updated_at' => now(),
        ],
        [
            'uuid'              => 'mismatched_location_cart_uuid',
            'public_id'         => 'mismatched_location_cart_public',
            'company_uuid'      => 'company_uuid',
            'unique_identifier' => 'mismatched-location-cart',
            'currency'          => 'USD',
            'items'             => json_encode([
                [
                    'product_id'        => 'product_public',
                    'store_id'          => 'store_different',
                    'store_location_id' => 'store_location_public',
                ],
            ]),
            'events'     => '[]',
            'expires_at' => now()->addHour(),
            'created_at' => now(),
            'updated_at' => now(),
        ],
    ]);
    session([
        'company'        => 'company_uuid',
        'storefront_key' => 'network_public',
    ]);
    $scopedLocation = Fleetbase\Storefront\Models\StoreLocation::where('public_id', 'store_location_public')
        ->whereHas('store.networks', fn ($query) => $query->where('network_uuid', session('storefront_network')))
        ->with('store')
        ->first();
    $scopedStore = Fleetbase\Storefront\Models\Store::where('public_id', 'store_public')
        ->whereHas('networks', fn ($query) => $query->where('network_uuid', session('storefront_network')))
        ->with('locations')
        ->first();
    expect(session('storefront_network'))->toBe('network_uuid')
        ->and($scopedLocation?->store?->public_id)->toBe('store_public')
        ->and(data_get($scopedStore, 'locations.0.public_id'))->toBe('store_location_public');
    $controller = new class extends ServiceQuoteProviderControllerStub {
        public function getPlaceFromId(string|array $id): ?Fleetbase\FleetOps\Models\Place
        {
            $place = new Fleetbase\FleetOps\Models\Place();
            $place->forceFill(['uuid' => 'destination_uuid', 'public_id' => 'place_destination']);

            return $place;
        }
    };

    $explicit = $controller->fromCartForNetwork(GetServiceQuoteFromCart::create('/quote', 'POST', [
        'destination' => 'place_destination',
        'cart'        => 'explicit-cart',
        'facilitator' => 'integrated_vendor_missing',
    ]));
    $default = $controller->fromCartForNetwork(GetServiceQuoteFromCart::create('/quote', 'POST', [
        'destination' => 'place_destination',
        'cart'        => 'default-cart',
        'facilitator' => 'integrated_vendor_missing',
    ]));
    $missingLocation = $controller->fromCartForNetwork(GetServiceQuoteFromCart::create('/quote', 'POST', [
        'destination' => 'place_destination',
        'cart'        => 'missing-location-cart',
    ]));
    $outsideLocation = $controller->fromCartForNetwork(GetServiceQuoteFromCart::create('/quote', 'POST', [
        'destination' => 'place_destination',
        'cart'        => 'outside-location-cart',
    ]));
    $mismatchedLocation = $controller->fromCartForNetwork(GetServiceQuoteFromCart::create('/quote', 'POST', [
        'destination' => 'place_destination',
        'cart'        => 'mismatched-location-cart',
    ]));

    expect($default->getData(true))->toBe(['error' => 'No service rates available!'])
        ->and($explicit->getData(true))->toBe(['error' => 'No service rates available!'])
        // a store location that no longer exists makes its line unavailable
        ->and($missingLocation->getStatusCode())->toBe(422)
        ->and($missingLocation->getData(true))->toBe([
            'errors' => ['Some items in your cart are no longer available.'],
            'code'   => 'cart_items_unavailable',
            'items'  => [['id' => 'cart_item_missing', 'product_id' => 'product_public', 'name' => 'Coffee']],
        ])
        ->and($outsideLocation->getStatusCode())->toBe(422)
        ->and($outsideLocation->getData(true))->toBe([
            'error' => 'One or more store locations are unavailable for this marketplace.',
        ])
        ->and($mismatchedLocation->getStatusCode())->toBe(422)
        ->and($mismatchedLocation->getData(true))->toBe([
            'error' => 'One or more store locations are unavailable for this marketplace.',
        ]);
});

test('service quote returns a stable error when no rates serve the route, whatever facilitator an app sends', function () {
    createServiceQuoteLookupSchema();
    $connection = Model::getConnectionResolver()->connection('mysql');
    $connection->table('carts')->insert([
        'uuid'              => 'cart_uuid',
        'public_id'         => 'cart_public',
        'unique_identifier' => 'browser-cart',
        'currency'          => 'USD',
        'items'             => json_encode([]),
        'events'            => json_encode([]),
        'expires_at'        => now()->addHour(),
        'created_at'        => now(),
        'updated_at'        => now(),
    ]);
    config(['fleetops.distance_matrix.provider' => 'calculate']);
    session([
        'company'        => null,
        'storefront_key' => null,
    ]);
    $controller = new class extends ServiceQuoteController {
        public function getPlaceFromId(string|array $id): ?Fleetbase\FleetOps\Models\Place
        {
            $place = new Fleetbase\FleetOps\Models\Place();
            $place->forceFill([
                'uuid'      => is_array($id) ? 'place_origin' : (string) $id,
                'public_id' => is_array($id) ? 'place_origin' : (string) $id,
                'location'  => new Fleetbase\LaravelMysqlSpatial\Types\Point(47.918, 106.917),
            ]);

            return $place;
        }
    };

    $response = $controller->fromCart(GetServiceQuoteFromCart::create('/quote', 'POST', [
        'origin'      => 'place_origin',
        'destination' => 'place_destination',
        'cart'        => 'browser-cart',
        'facilitator' => 'integrated_vendor_missing',
    ]));

    expect($response->getData(true))->toBe(['error' => 'No service rates available!']);
});

test('service quote persists local rate lines and selects all matching and fallback currencies', function () {
    createServiceQuoteLookupSchema();
    $connection = Model::getConnectionResolver()->connection('mysql');
    $connection->table('products')->insert([
        'uuid'         => 'product_uuid',
        'public_id'    => 'product_public',
        'company_uuid' => 'company_uuid',
        'name'         => 'Coffee',
        'description'  => 'Fresh coffee',
        'currency'     => 'USD',
        'sku'          => 'COFFEE-1',
        'price'        => 900,
        'sale_price'   => 800,
    ]);
    $connection->table('carts')->insert([
        'uuid'              => 'cart_uuid',
        'public_id'         => 'cart_public',
        'unique_identifier' => 'browser-cart',
        'currency'          => 'USD',
        'items'             => json_encode([
            ['product_id' => 'product_public'],
        ]),
        'events'            => '[]',
        'expires_at'        => now()->addHour(),
        'created_at'        => now(),
        'updated_at'        => now(),
    ]);
    session([
        'company'        => null,
        'storefront_key' => null,
    ]);
    $controller = new class extends ServiceQuoteProviderControllerStub {
        public function getPlaceFromId(string|array $id): ?Fleetbase\FleetOps\Models\Place
        {
            $place = new Fleetbase\FleetOps\Models\Place();
            $place->forceFill(['uuid' => (string) $id, 'public_id' => (string) $id]);

            return $place;
        }
    };
    $rate = function (string $uuid, string $currency, int $amount): ServiceRateQuoteStub {
        $rate = new ServiceRateQuoteStub();
        $rate->forceFill([
            'uuid'         => $uuid,
            'company_uuid' => 'rate_company_uuid',
            'currency'     => $currency,
        ]);
        $rate->quotedAmount = $amount;

        return $rate;
    };
    ServiceQuoteProviderControllerStub::$serviceRates = [
        $rate('rate_usd_high', 'USD', 1500),
        $rate('rate_usd_low', 'USD', 1000),
        $rate('rate_eur', 'EUR', 500),
    ];
    $requestData = [
        'origin'      => 'place_origin',
        'destination' => 'place_destination',
        'cart'        => 'browser-cart',
    ];

    $all = $controller->fromCart(GetServiceQuoteFromCart::create('/quote', 'POST', [
        ...$requestData,
        'all' => true,
    ]));
    $matching = $controller->fromCart(GetServiceQuoteFromCart::create('/quote', 'POST', $requestData));
    $connection->table('carts')->where('uuid', 'cart_uuid')->update(['currency' => 'JPY']);
    $fallback                                         = $controller->fromCart(GetServiceQuoteFromCart::create('/quote', 'POST', $requestData));
    $capturedRate                                     = ServiceQuoteProviderControllerStub::$serviceRates[1];
    ServiceQuoteProviderControllerStub::$serviceRates = [];

    expect($all)->toBeInstanceOf(Fleetbase\Http\Resources\FleetbaseResourceCollection::class)
        ->and($all->collection)->toHaveCount(3)
        ->and($matching)->toBeInstanceOf(Fleetbase\FleetOps\Http\Resources\v1\ServiceQuote::class)
        ->and($matching->resource->amount)->toBe(1000)
        ->and($fallback->resource->amount)->toBe(500)
        ->and($capturedRate->quotedEntities[0]->name)->toBe('Coffee')
        ->and($capturedRate->quotedWaypoints)->toHaveCount(2)
        ->and($connection->table('service_quotes')->count())->toBe(9)
        ->and($connection->table('service_quote_items')->count())->toBe(9);
});

test('network service quote resolves comma separated fallback origins before reporting no rates', function () {
    createServiceQuoteLookupSchema();
    $connection = Model::getConnectionResolver()->connection('mysql');
    seedServiceQuoteMarketplace();
    $connection->table('places')->insert([
        // The route is measured store to store, so the stores' places need coordinates.
        ['uuid' => 'place_one_uuid', 'public_id' => 'place_one', 'location' => serviceQuotePointWkb(47.92, 106.91)],
        ['uuid' => 'place_two_uuid', 'public_id' => 'place_two', 'location' => serviceQuotePointWkb(47.93, 106.93)],
    ]);
    $connection->table('store_locations')->insert([
        [
            'uuid'       => 'location_one_uuid',
            'public_id'  => 'store_location_one',
            'store_uuid' => 'store_uuid',
            'place_uuid' => 'place_one_uuid',
        ],
        [
            'uuid'       => 'location_two_uuid',
            'public_id'  => 'store_location_two',
            'store_uuid' => 'store_uuid',
            'place_uuid' => 'place_two_uuid',
        ],
    ]);
    $connection->table('carts')->insert([
        'uuid'              => 'cart_uuid',
        'public_id'         => 'cart_public',
        'unique_identifier' => 'network-cart',
        'currency'          => 'USD',
        'items'             => json_encode([]),
        'events'            => json_encode([]),
        'expires_at'        => now()->addHour(),
        'created_at'        => now(),
        'updated_at'        => now(),
    ]);
    config(['fleetops.distance_matrix.provider' => 'calculate']);
    session(['company' => null, 'storefront_key' => null]);
    $controller = new class extends ServiceQuoteController {
        public function getPlaceFromId(string|array $id): ?Fleetbase\FleetOps\Models\Place
        {
            $place = new Fleetbase\FleetOps\Models\Place();
            $place->forceFill([
                'uuid'      => 'destination_uuid',
                'public_id' => 'place_destination',
                'location'  => new Fleetbase\LaravelMysqlSpatial\Types\Point(47.918, 106.917),
            ]);

            return $place;
        }
    };

    $response = $controller->fromCartForNetwork(GetServiceQuoteFromCart::create('/quote', 'POST', [
        'origin'      => 'store_location_one,store_location_two',
        'destination' => 'place_destination',
        'cart'        => 'network-cart',
    ]));

    expect($response->getData(true))->toBe(['error' => 'No service rates available!']);
});

test('network service quote persists local rate lines and selects the lowest matching quote', function () {
    createServiceQuoteLookupSchema();
    $connection = Model::getConnectionResolver()->connection('mysql');
    seedServiceQuoteMarketplace();
    $connection->table('products')->insert([
        'uuid'         => 'product_uuid',
        'public_id'    => 'product_public',
        'company_uuid' => 'company_uuid',
        'name'         => 'Coffee',
        'description'  => 'Fresh coffee',
        'currency'     => 'USD',
        'sku'          => 'COFFEE-1',
        'price'        => 900,
        'sale_price'   => 800,
    ]);
    $connection->table('places')->insert([
        'uuid'      => 'origin_uuid',
        'public_id' => 'place_origin',
    ]);
    $connection->table('store_locations')->insert([
        'uuid'       => 'location_uuid',
        'public_id'  => 'store_location_origin',
        'store_uuid' => 'store_uuid',
        'place_uuid' => 'origin_uuid',
    ]);
    $connection->table('carts')->insert([
        'uuid'              => 'cart_uuid',
        'public_id'         => 'cart_public',
        'unique_identifier' => 'network-cart',
        'currency'          => 'USD',
        'items'             => json_encode([
            ['product_id' => 'product_public'],
        ]),
        'events'            => '[]',
        'expires_at'        => now()->addHour(),
        'created_at'        => now(),
        'updated_at'        => now(),
    ]);
    session([
        'company'        => null,
        'storefront_key' => null,
    ]);
    $controller = new class extends ServiceQuoteProviderControllerStub {
        public function getPlaceFromId(string|array $id): ?Fleetbase\FleetOps\Models\Place
        {
            $place = new Fleetbase\FleetOps\Models\Place();
            $place->forceFill(['uuid' => 'destination_uuid', 'public_id' => 'place_destination']);

            return $place;
        }
    };
    $high = new ServiceRateQuoteStub();
    $high->forceFill(['uuid' => 'rate_high', 'company_uuid' => 'company_uuid', 'currency' => 'USD']);
    $high->quotedAmount = 2200;
    $low                = new ServiceRateQuoteStub();
    $low->forceFill(['uuid' => 'rate_low', 'company_uuid' => 'company_uuid', 'currency' => 'USD']);
    $low->quotedAmount                                = 1700;
    ServiceQuoteProviderControllerStub::$serviceRates = [$high, $low];
    $requestData                                      = [
        'origin'      => 'store_location_origin',
        'destination' => 'place_destination',
        'cart'        => 'network-cart',
    ];

    $matching = $controller->fromCartForNetwork(GetServiceQuoteFromCart::create('/quote', 'POST', $requestData));
    $all      = $controller->fromCartForNetwork(GetServiceQuoteFromCart::create('/quote', 'POST', [
        ...$requestData,
        'all' => true,
    ]));
    $connection->table('carts')->where('uuid', 'cart_uuid')->update(['currency' => 'JPY']);
    $fallback                                         = $controller->fromCartForNetwork(GetServiceQuoteFromCart::create('/quote', 'POST', $requestData));
    ServiceQuoteProviderControllerStub::$serviceRates = [];

    expect($matching)->toBeInstanceOf(Fleetbase\FleetOps\Http\Resources\v1\ServiceQuote::class)
        ->and($matching->resource->amount)->toBe(1700)
        ->and($all)->toBeInstanceOf(Fleetbase\Http\Resources\FleetbaseResourceCollection::class)
        ->and($all->collection)->toHaveCount(2)
        ->and($fallback->resource->amount)->toBe(1700)
        ->and($low->quotedEntities[0]->name)->toBe('Coffee')
        ->and($low->quotedWaypoints)->toHaveCount(2)
        ->and($connection->table('service_quotes')->count())->toBe(6)
        ->and($connection->table('service_quote_items')->count())->toBe(6);
});
