<?php

use Fleetbase\FleetOps\Models\Order;
use Fleetbase\Pallet\Models\BinLocation;
use Fleetbase\Pallet\Models\Inventory;
use Fleetbase\Pallet\Models\InventoryReservation;
use Fleetbase\Pallet\Models\Product;
use Fleetbase\Pallet\Models\SalesOrder;
use Fleetbase\Pallet\Models\SalesReturn;
use Fleetbase\Pallet\Models\Shipment;
use Fleetbase\Pallet\Models\Warehouse;
use Fleetbase\Pallet\Support\Delivery;
use Fleetbase\Pallet\Support\Extensions;
use Fleetbase\Pallet\Support\OrderAllocation;
use Fleetbase\Pallet\Support\Picking;
use Fleetbase\Pallet\Support\Selling;
use Fleetbase\Pallet\Support\Warehouses;
use Fleetbase\Pallet\Support\Waves;
use Fleetbase\Storefront\Http\Controllers\Pallet\OrderSyncController;
use Fleetbase\Storefront\Models\PalletOrderSync;
use Fleetbase\Storefront\Models\PalletSyncConflict;
use Fleetbase\Storefront\Models\PalletSyncLog;
use Fleetbase\Storefront\Support\Pallet\Conflicts;
use Fleetbase\Storefront\Support\Pallet\Extension;
use Fleetbase\Storefront\Support\Pallet\OrderSync;
use Fleetbase\Storefront\Support\Pallet\OrderView;
use Fleetbase\Storefront\Support\Pallet\Rights;
use Fleetbase\Storefront\Support\Pallet\StatusBack;
use Fleetbase\Storefront\Support\Pallet\StoreMaps;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/*
 * Orders of a store in Pallet, in the lane where Pallet is installed beside Storefront (server/pallet-tests/Pest.php).
 * No gateway is called and nobody is told anything: both are faked.
 */

/** Stands in for Stripe's API: keeps what would have been refunded, and calls nobody. */
class PalletSyncStripe implements Stripe\HttpClient\ClientInterface
{
    public static array $refunds = [];

    public function request($method, $absUrl, $headers, $params, $hasFile, $apiMode = 'v1', $maxNetworkRetries = null)
    {
        str_ends_with($absUrl, '/refunds') && static::$refunds[] = (int) $params['amount'];

        return [json_encode(['id' => 're_fake', 'object' => 'refund', 'status' => 'succeeded', 'amount' => (int) ($params['amount'] ?? 0)]), 200, []];
    }
}

function palletSyncTables(): void
{
    $tables = [
        'stores'                  => ['public_id', 'company_uuid', 'name', 'currency', 'options', 'meta', 'order_config_uuid', 'logo_uuid', 'backdrop_uuid', 'timezone', 'key'],
        'networks'                => ['public_id', 'company_uuid', 'name'],
        'network_stores'          => ['network_uuid', 'store_uuid', 'category_uuid', 'status'],
        'products'                => ['public_id', 'company_uuid', 'store_uuid', 'category_uuid', 'primary_image_uuid', 'name', 'description', 'sku', 'price', 'sale_price', 'is_on_sale', 'is_available', 'is_bookable', 'track_inventory', 'currency', 'status', 'meta', 'slug'],
        'product_variants'        => ['public_id', 'product_uuid', 'name'],
        'product_variant_options' => ['public_id', 'product_variant_uuid', 'name', 'additional_cost', 'meta'],
        'checkouts'               => ['public_id', 'company_uuid', 'order_uuid', 'cart_uuid', 'store_uuid', 'network_uuid', 'gateway_uuid', 'stripe_payment_intent_id', 'owner_uuid', 'owner_type', 'token', 'amount', 'currency', 'options', 'cart_state', 'service_quote_uuid', 'is_cod', 'is_pickup', 'captured'],
        'gateways'                => ['public_id', 'company_uuid', 'owner_uuid', 'name', 'code', 'type', 'config', 'sandbox'],
        'orders'                  => ['public_id', 'company_uuid', 'customer_uuid', 'customer_type', 'payload_uuid', 'transaction_uuid', 'tracking_number_uuid', 'order_config_uuid', 'driver_assigned_uuid', 'meta', 'options', 'status', 'type', 'notes', 'scheduled_at', 'dispatched', 'started'],
        'payloads'                => ['public_id', 'company_uuid', 'pickup_uuid', 'dropoff_uuid', 'return_uuid', 'current_waypoint_uuid', 'cod_amount', 'cod_currency', 'cod_payment_method', 'payment_method', 'type', 'meta'],
        'entities'                => ['public_id', 'company_uuid', 'payload_uuid', 'customer_uuid', 'customer_type', 'tracking_number_uuid', 'photo_uuid', 'internal_id', 'name', 'description', 'currency', 'sku', 'price', 'sale_price', 'meta', 'slug', 'type', '_key'],
        'proofs'                  => ['public_id', 'company_uuid', 'order_uuid'],
        'waypoints'               => ['public_id', 'company_uuid', 'payload_uuid', 'place_uuid', 'tracking_number_uuid', 'customer_uuid', 'customer_type', 'type', 'order', 'meta'],
        'transactions'            => ['public_id', 'company_uuid', 'owner_uuid', 'owner_type', 'customer_uuid', 'customer_type', 'gateway_uuid', 'gateway_transaction_id', 'gateway', 'amount', 'net_amount', 'currency', 'description', 'reference', 'type', 'direction', 'status', 'settlement_status', 'settled_amount', 'settled_currency', 'payment_method', 'parent_transaction_uuid', 'notes', 'subject_uuid', 'subject_type', 'payer_uuid', 'payer_type', 'payee_uuid', 'payee_type', 'context_uuid', 'context_type', 'meta', '_key'],
        'transaction_items'       => ['public_id', 'transaction_uuid', 'amount', 'currency', 'details', 'code', 'meta'],
        'tracking_numbers'        => ['public_id', 'company_uuid', 'owner_uuid', 'owner_type', 'status_uuid', 'tracking_number', 'region', 'qr_code', 'barcode'],
        'tracking_statuses'       => ['_key', 'public_id', 'company_uuid', 'tracking_number_uuid', 'proof_uuid', 'status', 'details', 'code', 'complete', 'city', 'province', 'postal_code', 'country', 'location', 'meta', 'latitude', 'longitude'],
        'order_configs'           => ['public_id', 'company_uuid', 'name', 'namespace', 'description', 'key', 'status', 'version', 'core_service', 'flow', 'entities', 'tags', 'meta'],
        'promotion_redemptions'   => ['promotion_uuid', 'order_uuid', 'status', 'amount'],
        'promotions'              => ['public_id', 'company_uuid', 'owner_uuid', 'owner_type', 'status', 'type', 'is_automatic', 'starts_at', 'ends_at'],
    ];
    foreach ($tables as $name => $columns) {
        if (Schema::hasTable($name)) {
            $missing = array_diff($columns, Schema::getColumnListing($name));
            $missing && Schema::table($name, fn ($table) => array_map(fn ($column) => $table->text($column)->nullable(), $missing));
            continue;
        }
        Schema::create($name, function ($table) use ($columns) {
            $table->increments('id');
            $table->string('uuid')->nullable();
            foreach ($columns as $column) {
                $table->text($column)->nullable();
            }
            $table->timestamps();
            $table->softDeletes();
        });
    }
    foreach (['ST_GeomFromText', 'ST_PointFromText'] as $name) {
        DB::connection()->getPdo()->sqliteCreateFunction($name, fn ($text) => $text);
    }
    Schema::hasTable('pallet_store_maps') || (require dirname((new ReflectionClass(StoreMaps::class))->getFileName(), 4) . '/migrations/2026_12_18_000000_create_pallet_order_sync_tables.php')->up();
}

beforeEach(function () {
    config(['storefront.connection.db' => 'mysql', 'queue.default' => 'sync', 'cache.default' => 'array']);
    Stripe\ApiRequestor::setHttpClient(new PalletSyncStripe());
    PalletSyncStripe::$refunds = [];
    Mail::fake();
    Notification::fake();
    // what the sync reports is swallowed on purpose: kept here to be seen
    $this->reported = [];
    app(Illuminate\Contracts\Debug\ExceptionHandler::class)->reportable(function (Throwable $e) {
        $this->reported[] = $e;

        return false;
    });
    palletSyncTables();
    StoreMaps::flush();
    Extensions::forget();
    Extension::register();
    $this->company = (string) Str::uuid();
    session(['company' => $this->company, 'user' => null]);
    $this->warehouse = Warehouse::create(['company_uuid' => $this->company, 'name' => 'Store DC', 'code' => 'S' . Str::random(6), 'status' => 'active']);
    $this->other     = Warehouse::create(['company_uuid' => $this->company, 'name' => 'Cold Store', 'code' => 'C' . Str::random(6), 'status' => 'active']);
    $this->row       = function (string $table, array $values) {
        $values = array_map(fn ($value) => is_array($value) ? json_encode($value) : $value, $values) + ['uuid' => (string) Str::uuid(), 'company_uuid' => $this->company, 'public_id' => Str::singular($table) . '_' . Str::random(8), 'created_at' => now(), 'updated_at' => now()];
        DB::table($table)->insert(array_intersect_key($values, array_flip(Schema::getColumnListing($table))));

        return (object) $values;
    };
    $this->store   = ($this->row)('stores', ['name' => 'Test store', 'currency' => 'SGD']);
    $this->product = function (int $units = 10, bool $isLinked = true, int $price = 1000) {
        $sold = ($this->row)('products', ['store_uuid' => $this->store->uuid, 'name' => 'Bracket ' . Str::random(4), 'sku' => 'B-' . Str::random(6), 'price' => $price, 'sale_price' => 0, 'is_on_sale' => 0, 'is_available' => 1, 'currency' => 'SGD', 'status' => 'available']);
        $mine = Product::create(['company_uuid' => $this->company, 'name' => $sold->name, 'sku' => $sold->sku, 'storefront_product_uuid' => $isLinked ? $sold->uuid : null]);
        $units > 0 && ($this->stock)($mine, $this->warehouse, $units);

        return (object) ['sold' => $sold, 'mine' => $mine, 'price' => $price];
    };
    $this->stock = function (Product $product, Warehouse $where, int $units) {
        $bin = BinLocation::create(['company_uuid' => $this->company, 'warehouse_uuid' => $where->uuid, 'bin_number' => 'P-' . Str::random(5), 'status' => 'active']);

        return Inventory::create(['company_uuid' => $this->company, 'product_uuid' => $product->uuid, 'warehouse_uuid' => $where->uuid, 'bin_location_uuid' => $bin->uuid, 'quantity' => $units, 'reserved_quantity' => 0, 'available_quantity' => $units, 'status' => 'active']);
    };
    $this->map      = fn (array $rules = []) => StoreMaps::save(null, ['store_uuid' => $this->store->uuid, 'warehouse_uuid' => $this->warehouse->uuid, 'rules' => $rules]);
    $this->checkout = fn (array $lines) => ($this->row)('checkouts', ['public_id' => 'chkt_' . Str::random(8), 'store_uuid' => $this->store->uuid, 'stripe_payment_intent_id' => 'pi_fake', 'gateway_uuid' => ($this->row)('gateways', ['name' => 'Stripe', 'code' => 'stripe', 'type' => 'stripe', 'config' => ['secret_key' => 'sk_test_fake']])->uuid, 'cart_state' => ['items' => array_map(fn ($line) => ['id' => Str::random(6), 'product_id' => $line[0]->sold->public_id, 'store_id' => $this->store->public_id, 'name' => $line[0]->sold->name, 'quantity' => $line[1], 'variants' => [], 'subtotal' => $line[0]->price * $line[1]], $lines)]]);
    $this->order    = function (array $lines, array $meta = [], ?object $checkout = null) {
        $isCash  = ($meta['gateway'] ?? null) === 'cash';
        $total   = array_sum(array_map(fn ($line) => $line[0]->price * $line[1], $lines));
        $payload = ($this->row)('payloads', ['type' => 'storefront'] + ($isCash ? ['cod_amount' => $total + 500, 'cod_payment_method' => 'cash'] : []));
        foreach ($lines as [$product, $units]) {
            ($this->row)('entities', ['payload_uuid' => $payload->uuid, 'name' => $product->sold->name, 'meta' => ['product_id' => $product->sold->public_id, 'quantity' => $units, 'subtotal' => $product->price * $units, 'variants' => [], 'addons' => []]]);
        }

        return ($this->row)('orders', ['type' => 'storefront', 'status' => 'created', 'payload_uuid' => $payload->uuid, 'created_at' => now()->addSecond(), 'meta' => $meta + ['storefront' => 'Test store', 'storefront_id' => $this->store->public_id, 'checkout_id' => $checkout?->public_id, 'subtotal' => $total, 'delivery_fee' => 500, 'discount' => 0, 'total' => $total + 500, 'currency' => 'SGD', 'gateway' => 'stripe']]);
    };
    // what the store's own editor leaves behind
    $this->edit = function (object $order, array $units) {
        $total = 0;
        foreach (DB::table('entities')->where('payload_uuid', $order->payload_uuid)->orderBy('id')->get() as $at => $entity) {
            $meta  = json_decode($entity->meta, true);
            $each  = $meta['subtotal'] / $meta['quantity'];
            $count = $units[$at] ?? $meta['quantity'];
            $count > 0 ? DB::table('entities')->where('id', $entity->id)->update(['meta' => json_encode(['quantity' => $count, 'subtotal' => $each * $count] + $meta)]) : DB::table('entities')->where('id', $entity->id)->update(['deleted_at' => now()]);
            $total += $each * $count;
        }
        $meta = json_decode(DB::table('orders')->where('uuid', $order->uuid)->value('meta'), true);
        DB::table('orders')->where('uuid', $order->uuid)->update(['meta' => json_encode(['subtotal' => $total, 'total' => $total + 500] + $meta)]);
    };
    $this->cancel = fn (object $order) => DB::table('orders')->where('uuid', $order->uuid)->update(['status' => 'canceled']);
    $this->so     = fn (object $order) => SalesOrder::with('items')->where('meta->storefront->order_uuid', $order->uuid)->first();
    $this->held   = fn (Product $product) => (int) InventoryReservation::where('product_uuid', $product->uuid)->where('status', 'active')->sum('quantity');
    $this->pick   = function (SalesOrder $order) {
        $wave = Waves::create(['warehouse_uuid' => $order->warehouse_uuid, 'orders' => [$order->uuid]]);
        Waves::release($wave);
        foreach ($wave->pickLists()->get() as $list) {
            Picking::start($list->fresh());
            foreach ($list->fresh()->items as $item) {
                $item->update(['located_at' => now(), 'scanned_at' => now()]);
                Picking::pick($list->fresh(), $item->uuid, (int) $item->quantity_requested);
            }
            Picking::complete($list->fresh());
        }

        return $order->fresh();
    };
});

// what the sync swallows is reported, and only the test that breaks it may do so
afterEach(function () {
    Stripe\ApiRequestor::setHttpClient(new Stripe\HttpClient\CurlClient());
    expect(array_map(fn ($e) => $e->getMessage(), $this->reported ?? []))->toBe([]);
});

test('an order of a mapped store becomes one sales order, however often it is told', function () {
    $product = ($this->product)(10);
    ($this->map)();
    $order = ($this->order)([[$product, 3]]);

    OrderSync::order($order->uuid);
    OrderSync::order($order->uuid);
    OrderSync::reconcile($order->uuid);

    expect(SalesOrder::where('channel', 'storefront')->where('company_uuid', $this->company)->count())->toBe(1);
    $so = ($this->so)($order);
    expect($so->status)->not->toBe('draft')
        ->and($so->channel_reference)->toBe($order->public_id)
        ->and($so->warehouse_uuid)->toBe($this->warehouse->uuid)
        ->and((int) $so->total)->toBe(3500)
        ->and((int) $so->items[0]->quantity)->toBe(3)
        ->and(OrderAllocation::holdsOf($so)->sum('quantity'))->toBe(3)
        ->and(PalletOrderSync::where('order_uuid', $order->uuid)->value('state'))->toBe('synced')
        ->and(PalletSyncLog::where('order_uuid', $order->uuid)->where('result', 'created')->count())->toBe(1);

    // the row lost after a crash: the sales order is found, not made again
    PalletOrderSync::where('order_uuid', $order->uuid)->forceDelete();
    OrderSync::reconcile($order->uuid);
    expect(SalesOrder::where('channel', 'storefront')->where('company_uuid', $this->company)->count())->toBe(1);
});

test('a store nobody mapped, one that is off, and orders from before the mapping stay out of Pallet', function () {
    $product = ($this->product)(10);
    $early   = ($this->order)([[$product, 1]]);
    OrderSync::order($early->uuid);
    expect(($this->so)($early))->toBeNull()->and(PalletOrderSync::where('company_uuid', $this->company)->count())->toBe(0);

    DB::table('orders')->where('uuid', $early->uuid)->update(['created_at' => now()->subHour()]);
    $map = ($this->map)();
    OrderSync::order($early->uuid);
    OrderSync::sweep();
    expect(($this->so)($early))->toBeNull();

    StoreMaps::save($map, ['is_active' => false]);
    $off = ($this->order)([[$product, 1]]);
    OrderSync::order($off->uuid);
    expect(($this->so)($off))->toBeNull()->and(($this->held)($product->mine))->toBe(0);
});

test('a discount is in the prices and delivery is the shipping, so both add up to what was paid', function () {
    $one = ($this->product)(10, true, 1000);
    $two = ($this->product)(10, true, 333);
    ($this->map)();
    $order = ($this->order)([[$one, 3], [$two, 1]], ['discount' => 500, 'total' => 3333]);
    OrderSync::order($order->uuid);
    $so = ($this->so)($order);

    expect((int) $so->total)->toBe(3333)->and((int) $so->shipping)->toBe(500);
});

test('an unpaid order waits when the rule says paid, and cash on delivery does not', function () {
    $product = ($this->product)(10);
    $map     = ($this->map)();
    $unpaid  = ($this->order)([[$product, 1]], ['payment_status' => 'unpaid']);
    $cash    = ($this->order)([[$product, 1]], ['gateway' => 'cash']);
    OrderSync::order($unpaid->uuid);
    OrderSync::order($cash->uuid);
    expect(($this->so)($unpaid))->toBeNull()->and(($this->so)($cash))->not->toBeNull()->and(PalletOrderSync::where('order_uuid', $unpaid->uuid)->value('state'))->toBe('waiting');

    StoreMaps::save($map, ['rules' => ['create_on' => 'placed']]);
    OrderSync::order($unpaid->uuid);
    expect(($this->so)($unpaid))->not->toBeNull();
});

test('a checkout holds stock, and the order takes the holds over', function () {
    $product  = ($this->product)(5);
    ($this->map)(['hold_minutes' => 45]);
    $checkout = ($this->checkout)([[$product, 3]]);
    OrderSync::checkout($checkout->uuid);
    OrderSync::checkout($checkout->uuid);

    $holds = InventoryReservation::where('product_uuid', $product->mine->uuid)->where('status', 'active')->get();
    expect($holds->sum('quantity'))->toBe(3)->and((int) round(abs(now()->diffInMinutes($holds[0]->expires_at))))->toBe(45);

    $order = ($this->order)([[$product, 3]], [], $checkout);
    OrderSync::order($order->uuid);
    expect(($this->held)($product->mine))->toBe(3)
        ->and(OrderAllocation::holdsOf(($this->so)($order))->sum('quantity'))->toBe(3)
        ->and(data_get(PalletOrderSync::where('order_uuid', $order->uuid)->first()->data, 'checkout_units'))->toBe(3)
        ->and(Inventory::where('product_uuid', $product->mine->uuid)->value('available_quantity'))->toBe(2);

    // a late word about the checkout changes nothing
    OrderSync::checkout($checkout->uuid);
    expect(($this->held)($product->mine))->toBe(3);
});

test('a checkout that is priced again holds what its cart is now, and one that ended holds nothing', function () {
    $product  = ($this->product)(5);
    ($this->map)();
    $checkout = ($this->checkout)([[$product, 3]]);
    OrderSync::checkout($checkout->uuid);
    $state                         = json_decode($checkout->cart_state, true);
    $state['items'][0]['quantity'] = 2;
    DB::table('checkouts')->where('uuid', $checkout->uuid)->update(['cart_state' => json_encode($state)]);
    OrderSync::checkout($checkout->uuid);
    expect(($this->held)($product->mine))->toBe(2);

    DB::table('checkouts')->where('uuid', $checkout->uuid)->update(['deleted_at' => now()]);
    OrderSync::checkout($checkout->uuid);
    expect(($this->held)($product->mine))->toBe(0);
});

test('a checkout hold that runs out is let go and written down once', function () {
    $product  = ($this->product)(5);
    ($this->map)();
    $checkout = ($this->checkout)([[$product, 2]]);
    OrderSync::checkout($checkout->uuid);
    $this->travel(31)->minutes();
    OrderSync::sweep();
    OrderSync::sweep();

    expect(($this->held)($product->mine))->toBe(0)
        ->and(PalletSyncLog::where('checkout_uuid', $checkout->uuid)->where('event', 'expired')->get()->map(fn ($entry) => $entry->data['units'])->all())->toBe([2]);
});

test('an edit before picking is applied, also one that takes a line off and adds another', function () {
    $one = ($this->product)(10);
    $two = ($this->product)(10);
    ($this->map)();
    $order = ($this->order)([[$one, 2], [$two, 1]]);
    OrderSync::order($order->uuid);
    ($this->edit)($order, [5, 0]);
    OrderSync::order($order->uuid);

    $so = ($this->so)($order);
    expect($so->items->mapWithKeys(fn ($item) => [$item->product_uuid => (int) $item->quantity])->all())->toBe([$one->mine->uuid => 5])
        ->and((int) $so->total)->toBe(5500)
        ->and(($this->held)($one->mine))->toBe(5)->and(($this->held)($two->mine))->toBe(0)
        ->and(PalletSyncConflict::where('order_uuid', $order->uuid)->count())->toBe(0);
});

test('an edit after picking is a conflict, and applying it puts the units back', function () {
    $product = ($this->product)(10);
    ($this->map)();
    $order = ($this->order)([[$product, 2]]);
    OrderSync::order($order->uuid);
    ($this->pick)(($this->so)($order));
    ($this->edit)($order, [1]);
    OrderSync::order($order->uuid);
    OrderSync::order($order->uuid);

    $conflict = PalletSyncConflict::where('order_uuid', $order->uuid)->sole();
    expect($conflict->kind)->toBe('edited')->and(Selling::line(($this->so)($order)->items[0])['quantity'])->toBe(2);
    $show = Conflicts::show($conflict);
    expect($show['less'])->toBe(1)->and($show['writes']['put_backs'][0]['units'])->toBe(1)->and($show['keep']['direction'])->toBe('charge')->and($show['keep']['amount'])->toBe(1000);

    Conflicts::resolve($conflict, ['how' => 'apply']);
    $so = ($this->so)($order);
    expect($conflict->fresh()->status)->toBe('resolved')->and($conflict->fresh()->resolution)->toBe('apply')
        ->and(Selling::line($so->items[0])['quantity'])->toBe(1)->and((int) $so->total)->toBe(1500)
        ->and($so->put_backs)->toHaveCount(1)
        ->and(PalletSyncStripe::$refunds)->toBe([]);
});

test('an edit that is taken back on the store settles its conflict', function () {
    $product = ($this->product)(10);
    ($this->map)();
    $order = ($this->order)([[$product, 2]]);
    OrderSync::order($order->uuid);
    ($this->pick)(($this->so)($order));
    ($this->edit)($order, [1]);
    OrderSync::order($order->uuid);
    ($this->edit)($order, [2]);
    OrderSync::order($order->uuid);

    expect(PalletSyncConflict::where('order_uuid', $order->uuid)->sole()->resolution)->toBe('same_again')->and(PalletOrderSync::where('order_uuid', $order->uuid)->value('state'))->toBe('synced');
});

test('keeping what Pallet has changes the store back, for the amount that was confirmed', function () {
    $product = ($this->product)(10);
    ($this->map)();
    $order = ($this->order)([[$product, 2]], ['gateway' => 'cash']);
    OrderSync::order($order->uuid);
    ($this->pick)(($this->so)($order));
    ($this->edit)($order, [1]);
    DB::table('payloads')->where('uuid', $order->payload_uuid)->update(['cod_amount' => 1500]);
    OrderSync::order($order->uuid);
    $conflict = PalletSyncConflict::where('order_uuid', $order->uuid)->sole();

    expect(fn () => Conflicts::resolve($conflict, ['how' => 'keep', 'confirm_amount' => 900]))->toThrow(RuntimeException::class, 'Check it and confirm again');
    Conflicts::resolve($conflict, ['how' => 'keep', 'confirm_amount' => 1000]);

    expect(json_decode(DB::table('orders')->where('uuid', $order->uuid)->value('meta'), true)['total'])->toBe(2500)
        ->and((int) DB::table('payloads')->where('uuid', $order->payload_uuid)->value('cod_amount'))->toBe(2500)
        ->and(Selling::line(($this->so)($order)->items[0])['quantity'])->toBe(2)
        ->and($conflict->fresh()->resolution)->toBe('keep');
    Notification::assertNothingSent();
});

test('a sold out product is a conflict that another warehouse can settle', function () {
    $product = ($this->product)(1);
    ($this->stock)($product->mine, $this->other, 5);
    ($this->map)();
    $order = ($this->order)([[$product, 3]]);
    OrderSync::order($order->uuid);
    $conflict = PalletSyncConflict::where('order_uuid', $order->uuid)->sole();
    $show     = Conflicts::show($conflict);
    expect($conflict->kind)->toBe('oversold')->and($show['lines'][0]['short'])->toBe(2)->and(array_column($show['others'], 'uuid'))->toBe([$this->other->uuid])->and($show['refund']['amount'])->toBe(2000);

    Conflicts::resolve($conflict, ['how' => 'second', 'warehouse_uuid' => $this->other->uuid]);
    $so = ($this->so)($order);
    expect(OrderAllocation::holdsOf($so)->groupBy('warehouse_uuid')->map->sum('quantity')->all())->toEqual([$this->warehouse->uuid => 1, $this->other->uuid => 2])->and($conflict->fresh()->resolution)->toBe('second');
});

test('a backorder tells the customer only when somebody says so', function () {
    $product = ($this->product)(0);
    ($this->map)();
    $order = ($this->order)([[$product, 3]]);
    OrderSync::order($order->uuid);
    Conflicts::resolve(PalletSyncConflict::where('order_uuid', $order->uuid)->sole(), ['how' => 'backorder']);

    expect(data_get(($this->so)($order)->items[0]->decision, 'kind'))->toBe('partial')->and(data_get(json_decode(DB::table('orders')->where('uuid', $order->uuid)->value('meta'), true), 'pallet.status'))->toBe('backordered');
    Notification::assertNothingSent();
    // a word about the order later does not raise it again
    OrderSync::order($order->uuid);
    expect(PalletSyncConflict::where('order_uuid', $order->uuid)->where('status', 'open')->count())->toBe(0);
});

test('canceling the short units refunds through the store, once, and only the confirmed amount', function () {
    $product  = ($this->product)(1);
    ($this->map)(['reserve' => false]);
    $checkout = ($this->checkout)([[$product, 3]]);
    $order    = ($this->order)([[$product, 3]], [], $checkout);
    OrderSync::order($order->uuid);
    $conflict = PalletSyncConflict::where('order_uuid', $order->uuid)->sole();

    expect(fn () => Conflicts::resolve($conflict, ['how' => 'cancel']))->toThrow(RuntimeException::class)->and(PalletSyncStripe::$refunds)->toBe([]);
    Conflicts::resolve($conflict, ['how' => 'cancel', 'confirm_amount' => 2000, 'settlement' => 'refund']);

    expect(PalletSyncStripe::$refunds)->toBe([2000])
        ->and(Selling::line(($this->so)($order)->items[0])['quantity'])->toBe(1)
        ->and((int) ($this->so)($order)->total)->toBe(1500)
        // a second click still has the conflict as it was
        ->and(fn () => Conflicts::resolve($conflict->setRawAttributes(['status' => 'open'] + $conflict->getAttributes(), true), ['how' => 'cancel', 'confirm_amount' => 2000, 'settlement' => 'refund']))->toThrow(RuntimeException::class, 'already resolved')
        ->and(PalletSyncStripe::$refunds)->toBe([2000]);
    Notification::assertNothingSent();
});

test('canceling before picking cancels the sales order, after picking it is a conflict', function () {
    $product = ($this->product)(10);
    ($this->map)();
    $early = ($this->order)([[$product, 2]]);
    $late  = ($this->order)([[$product, 2]]);
    OrderSync::order($early->uuid);
    OrderSync::order($late->uuid);
    ($this->pick)(($this->so)($late));
    ($this->cancel)($early);
    ($this->cancel)($late);
    OrderSync::order($early->uuid);
    OrderSync::order($late->uuid);

    expect(($this->so)($early)->status)->toBe('cancelled')->and(OrderAllocation::holdsOf(($this->so)($early)))->toHaveCount(0)->and(($this->so)($late)->status)->not->toBe('cancelled');
    $conflict = PalletSyncConflict::where('order_uuid', $late->uuid)->sole();
    expect(Conflicts::show($conflict)['keep'])->toBeNull()->and(fn () => Conflicts::resolve($conflict, ['how' => 'keep']))->toThrow(RuntimeException::class);
    Conflicts::resolve($conflict, ['how' => 'apply']);
    expect(($this->so)($late)->status)->toBe('cancelled')->and(($this->so)($late)->put_backs)->not->toBeEmpty();
});

test('a product that is not linked stops the order until it is', function () {
    $product = ($this->product)(10, false);
    ($this->map)();
    $order = ($this->order)([[$product, 2]]);
    OrderSync::order($order->uuid);
    $conflict = PalletSyncConflict::where('order_uuid', $order->uuid)->sole();
    expect($conflict->kind)->toBe('unlinked')->and(($this->so)($order))->toBeNull()->and(fn () => Conflicts::resolve($conflict, ['how' => 'retry']))->toThrow(RuntimeException::class, 'Link it first');

    $product->mine->update(['storefront_product_uuid' => $product->sold->uuid]);
    expect(($this->so)($order))->not->toBeNull()->and($conflict->fresh()->resolution)->toBe('linked');
});

test('shipping and its undo go back to the store, and a return only names the refund', function () {
    $product = ($this->product)(10);
    ($this->map)();
    $order = ($this->order)([[$product, 2]]);
    OrderSync::order($order->uuid);
    $so = ($this->so)($order);
    $so->items[0]->update(['quantity_fulfilled' => 2]);
    $shipment = Shipment::create(['company_uuid' => $this->company, 'sales_order_uuid' => $so->uuid, 'warehouse_uuid' => $this->warehouse->uuid, 'number' => 'SH-T1', 'status' => 'shipped', 'method' => 'carrier', 'carrier' => 'Ninja Van', 'tracking_number' => 'NV123', 'posted_at' => now()]);
    StatusBack::shipment($shipment, 'shipped');
    $meta = json_decode(DB::table('orders')->where('uuid', $order->uuid)->value('meta'), true);
    expect(DB::table('orders')->where('uuid', $order->uuid)->value('status'))->toBe('shipped')->and(data_get($meta, 'pallet.shipments.0.tracking_number'))->toBe('NV123')
        ->and(StatusBack::writes($so, $shipment)[0]['name'])->toBe("Storefront {$order->public_id}");

    StatusBack::shipment($shipment, 'shipped');
    expect(DB::table('tracking_statuses')->count())->toBe(1);

    $return = new SalesReturn(['company_uuid' => $this->company, 'sales_order_uuid' => $so->uuid, 'credit_total' => 1000]);
    expect(StatusBack::credits($return, false)[0]['text'])->toContain('Nothing is refunded from Pallet')->and(PalletSyncStripe::$refunds)->toBe([]);

    StatusBack::shipment($shipment, 'undone');
    expect(DB::table('orders')->where('uuid', $order->uuid)->value('status'))->toBe('created')->and(PalletSyncLog::where('order_uuid', $order->uuid)->where('result', 'failed')->count())->toBe(0);
});

test('our own driver delivers the order the customer placed, not a second one', function () {
    $product = ($this->product)(10);
    ($this->map)();
    $order = ($this->order)([[$product, 2]]);
    OrderSync::order($order->uuid);
    $place = (string) Str::uuid();
    $this->warehouse->update(['place_uuid' => $place]);
    $so = ($this->so)($order);
    $so->update(['ship_to' => ['line' => '1 Test Road', 'city' => 'Singapore']]);
    $ship  = fn (string $number) => Shipment::create(['company_uuid' => $this->company, 'sales_order_uuid' => $so->uuid, 'warehouse_uuid' => $this->warehouse->uuid, 'number' => $number, 'status' => 'waiting', 'method' => 'own_fleet', 'post_at' => 'collection']);
    $first = $ship('SH-F1');
    $had   = DB::table('orders')->count();
    $made  = Delivery::create($so->fresh(), $first, collect());
    $first->update(['fleetops_order_uuid' => $made->uuid]);

    expect($made->uuid)->toBe($order->uuid)->and(DB::table('orders')->count())->toBe($had)
        ->and(DB::table('payloads')->where('uuid', $order->payload_uuid)->value('pickup_uuid'))->toBe($place)
        ->and(Delivery::isShared($first->fresh()))->toBeTrue();

    // taking the shipment back leaves the customer's order as it is
    Delivery::cancel($first->fresh());
    expect(DB::table('orders')->where('uuid', $order->uuid)->value('status'))->toBe('created');

    // its driver moves it through its own steps
    StatusBack::shipment($first->fresh()->fill(['posted_at' => now()]), 'shipped');
    expect(DB::table('orders')->where('uuid', $order->uuid)->value('status'))->toBe('created');
});

test('a warehouse says which stores ship from it', function () {
    expect(Warehouses::links($this->warehouse)['facts'])->toBe([])->and(StoreMaps::whenDefault())->toBe([]);
    ($this->map)();
    expect(Warehouses::links($this->warehouse)['facts'])->toBe([['name' => 'Storefront orders', 'text' => 'Ship from here: Test store']])
        ->and(Warehouses::links($this->other)['facts'])->toBe([])
        ->and(StoreMaps::whenDefault()[0]['after'])->toBe('Stays the same');
});

test('nothing that goes wrong in Pallet reaches the customer', function () {
    $product  = ($this->product)(10);
    ($this->map)();
    $checkout = ($this->checkout)([[$product, 2]]);
    $order    = ($this->order)([[$product, 2]], [], $checkout);
    Extensions::add(Extensions::SALES_LOCKS, 'broken', fn () => throw new LogicException('broken'));
    SalesOrder::creating($fail = fn () => config('pallet-sync-test.fail') ? throw new LogicException('SQLSTATE secret') : null);
    config(['pallet-sync-test.fail' => true]);
    OrderSync::checkout($checkout->uuid);
    OrderSync::order($order->uuid);

    $row = PalletOrderSync::where('order_uuid', $order->uuid)->sole();
    expect($row->state)->toBe('failed')->and($row->data['error'])->not->toContain('SQLSTATE')->and(($this->so)($order))->toBeNull()
        // what the checkout held is still held
        ->and(($this->held)($product->mine))->toBe(2);

    expect($this->reported)->not->toBe([]);
    $this->reported = [];
    config(['pallet-sync-test.fail' => false]);
    $this->travel(2)->minutes();
    OrderSync::sweep();
    expect(($this->so)($order))->not->toBeNull()->and($row->fresh()->state)->toBe('synced');
});

test('the store keeps its fields, and resolving asks for the permission of what it does', function () {
    $product = ($this->product)(1);
    ($this->map)();
    $order = ($this->order)([[$product, 3]]);
    OrderSync::order($order->uuid);
    $so = ($this->so)($order);
    expect(array_column(Selling::locked($so), 'field'))->toContain('customer_uuid', 'ship_to')->and(fn () => Selling::save($so, ['ship_to' => ['line' => 'Elsewhere 1']]))->toThrow(RuntimeException::class, 'came from Storefront');

    $user = (string) Str::uuid();
    DB::table('users')->insert(['uuid' => $user, 'company_uuid' => $this->company, 'name' => 'Picker', 'type' => 'user']);
    DB::table('company_users')->insert(['uuid' => (string) Str::uuid(), 'company_uuid' => $this->company, 'user_uuid' => $user]);
    allow('view sales-order', $user);
    session(['user' => $user]);
    expect(fn () => Conflicts::resolve(PalletSyncConflict::where('order_uuid', $order->uuid)->sole(), ['how' => 'backorder']))->toThrow(RuntimeException::class, 'permission');
});

/** What a controller answered: its status and its body. */
function palletSyncAnswer($response): array
{
    return [$response->getStatusCode(), json_decode($response->getContent(), true)];
}

test('the sync screens: stores, choices, the log and its filters, conflicts and trying an order again', function () {
    $controller = new OrderSyncController();
    $product    = ($this->product)(1);
    $network    = ($this->row)('networks', ['name' => 'Test network']);
    ($this->row)('network_stores', ['network_uuid' => $network->uuid, 'store_uuid' => $this->store->uuid]);
    $other = ($this->row)('stores', ['name' => 'Second store', 'currency' => 'SGD']);

    // nobody mapped anything yet: every store is listed, unmapped
    [$status, $body] = palletSyncAnswer($controller->stores());
    expect($status)->toBe(200)->and(array_column(array_column($body['stores'], 'store'), 'name'))->toBe(['Second store', 'Test store'])->and($body['conflicts'])->toBe(0)->and($body['refusal'])->toBeNull();
    [, $choices] = palletSyncAnswer($controller->choices());
    expect(collect($choices['stores'])->firstWhere('uuid', $this->store->uuid))->toMatchArray(['linked' => 1, 'networks' => [$network->uuid]])
        ->and(array_column($choices['networks'], 'uuid'))->toBe([$network->uuid])->and(array_column($choices['warehouses'], 'name'))->toBe(['Cold Store', 'Store DC'])->and($choices['defaults'])->toBe(StoreMaps::RULES);

    // what a map is refused for
    $map     = fn (array $data) => palletSyncAnswer($controller->map(Request::create('/', 'POST', $data)));
    $refused = fn (array $data) => $map($data)[1]['errors'][0];
    expect($refused([]))->toBe('Choose a store or a network.')
        ->and($refused(['store_uuid' => (string) Str::uuid()]))->toBe('That store could not be found.')
        ->and($refused(['network_uuid' => (string) Str::uuid()]))->toBe('That network could not be found.')
        ->and($refused(['store_uuid' => $other->uuid]))->toBe('Choose the warehouse its orders ship from.')
        ->and($refused(['store_uuid' => $other->uuid, 'warehouse_uuid' => $this->warehouse->uuid, 'rules' => ['hold_minutes' => 0]]))->toBe('A checkout holds stock between 1 minute and 24 hours.')
        ->and($refused(['store_uuid' => $other->uuid, 'warehouse_uuid' => $this->warehouse->uuid, 'rules' => ['create_on' => 'shipped']]))->toBe('Choose when the sales order is created.')
        ->and(StoreMaps::for(null, null))->toBeNull();

    [$status, $made] = $map(['store_uuid' => $this->store->uuid, 'warehouse_uuid' => $this->warehouse->uuid, 'rules' => ['hold_minutes' => '45', 'reserve' => 'true']]);
    expect($status)->toBe(200)->and($refused(['store_uuid' => $this->store->uuid, 'warehouse_uuid' => $this->warehouse->uuid]))->toBe('That is already mapped. Change its rules instead.');
    [, $whole]          = $map(['network_uuid' => $network->uuid, 'warehouse_uuid' => $this->other->uuid]);
    [$status, $changed] = palletSyncAnswer($controller->change(Request::create('/', 'PUT', ['warehouse_uuid' => $this->other->uuid, 'is_active' => 'false']), $whole['uuid']));
    expect($status)->toBe(200)->and($changed['uuid'])->toBe($whole['uuid'])->and(StoreMaps::rules(StoreMaps::find($made['uuid']))['hold_minutes'])->toBe(45);

    // orders come, one short of stock
    $order = ($this->order)([[$product, 3]]);
    OrderSync::order($order->uuid);
    $fine = ($this->order)([[($this->product)(10), 1]]);
    OrderSync::order($fine->uuid);
    [, $body] = palletSyncAnswer($controller->stores());
    $row      = collect($body['stores'])->firstWhere('uuid', $made['uuid']);
    expect($body['conflicts'])->toBe(1)->and($row['conflicts'])->toBe(1)->and($row['network'])->toBeNull()->and($row['last']['id'])->toBe($fine->public_id)
        ->and(collect($body['stores'])->firstWhere('uuid', $whole['uuid'])['network']['name'])->toBe('Test network')
        ->and(collect($body['log'])->firstWhere('result', 'conflict')['is_open'])->toBeTrue();

    $log = fn (array $query = []) => palletSyncAnswer($controller->log(Request::create('/', 'GET', $query)))[1];
    $all = $log(['store' => $made['uuid']]);
    expect($all['has_more'])->toBeFalse()->and(count($all['log']))->toBeGreaterThan(1)
        ->and(array_unique(array_column($log(['result' => 'problems'])['log'], 'result')))->toBe(['conflict'])
        ->and(array_unique(array_column($log(['result' => $event = collect($all['log'])->firstWhere('result', 'created')['event']])['log'], 'event')))->toBe([$event])
        ->and(array_unique(array_column(array_column($log(['query' => Str::after($fine->public_id, '_')])['log'], 'order'), 'id')))->toBe([$fine->public_id])
        ->and($log(['before' => $all['log'][count($all['log']) - 1]['id']])['log'])->toBe([])
        ->and(collect($all['log'])->firstWhere('sales_order', '!=', null)['sales_order']['number'])->not->toBeNull();
    foreach (range(1, 51) as $n) {
        PalletSyncLog::create(['company_uuid' => $this->company, 'order_id' => "many_{$n}", 'event' => 'noted', 'result' => 'sent']);
    }
    expect($log()['has_more'])->toBeTrue()->and($log())->log->toHaveCount(50);

    // conflicts, one of them, and resolving it
    $conflict        = PalletSyncConflict::where('order_uuid', $order->uuid)->sole();
    [$status, $rows] = palletSyncAnswer($controller->conflicts(Request::create('/', 'GET')));
    expect($status)->toBe(200)->and(palletSyncAnswer($controller->conflict($conflict->uuid))[1]['lines'][0]['short'])->toBe(2);
    [$status, $done] = palletSyncAnswer($controller->resolve(Request::create('/', 'POST', ['how' => 'backorder']), $conflict->uuid));
    expect($status)->toBe(200)->and($done)->toBe(['uuid' => $conflict->uuid, 'status' => 'resolved', 'resolution' => 'backorder'])
        ->and(palletSyncAnswer($controller->resolve(Request::create('/', 'POST', ['how' => 'backorder']), $conflict->uuid))[0])->toBe(409);

    // an order that failed is tried again; one that is not there is not found
    PalletOrderSync::where('order_uuid', $fine->uuid)->update(['state' => 'failed']);
    expect(palletSyncAnswer($controller->sync($fine->uuid)))->toBe([200, ['state' => 'synced']])
        ->and(fn () => $controller->sync((string) Str::uuid()))->toThrow(Illuminate\Database\Eloquent\ModelNotFoundException::class);

    // taking a map away, and a map that is gone
    expect(palletSyncAnswer($controller->unmap($whole['uuid'])))->toBe([200, ['uuid' => $whole['uuid']]])
        ->and(palletSyncAnswer($controller->unmap($whole['uuid'])))->toBe([422, ['errors' => ['This store is not mapped any more.']]]);
});

test('the sync screens are closed where the sync is not set up', function () {
    config(['storefront.connection.db' => 'not-a-connection']);
    StoreMaps::flush();
    expect(palletSyncAnswer((new OrderSyncController())->stores()))->toBe([422, ['errors' => ['Storefront’s order sync is not set up here.']]]);
    config(['storefront.connection.db' => 'mysql']);
    StoreMaps::flush();
});

test('the store screens ask for Storefront permissions once Storefront has any, and administrators always may', function () {
    $controller = new OrderSyncController();
    $person     = function (string $type = 'user') {
        $user = (string) Str::uuid();
        DB::table('users')->insert(['uuid' => $user, 'company_uuid' => $this->company, 'name' => 'Clerk', 'type' => $type]);
        DB::table('company_users')->insert(['uuid' => (string) Str::uuid(), 'company_uuid' => $this->company, 'user_uuid' => $user]);

        return $user;
    };
    $clerk = $person();
    session(['user' => $clerk]);
    // no Storefront permission exists yet: nobody is refused
    expect(palletSyncAnswer($controller->choices())[0])->toBe(200);

    allow('storefront update store', $person());
    expect(palletSyncAnswer($controller->choices()))->toBe([403, ['errors' => ['You do not have permission to view stores in Storefront. An administrator can give it to you in IAM.']]])
        ->and(Rights::refusalOf('storefront view store'))->toContain('permission')
        ->and(fn () => Rights::require('storefront view store'))->toThrow(RuntimeException::class, 'permission');

    allow('storefront view store', $clerk);
    expect(palletSyncAnswer($controller->choices())[0])->toBe(200)->and(Rights::refusalOf('storefront view store', 'storefront update store'))->toContain('update stores')->and(Rights::refusalOf())->toBeNull();

    session(['user' => $person('admin')]);
    expect(Rights::refusal('storefront update store'))->toBeNull();
    Rights::require('storefront update store');
    session(['user' => null]);
});

test('a sales order from a store shows its order, payment, holds, sync and history in Pallet', function () {
    $product = ($this->product)(1);
    ($this->map)();
    $order = ($this->order)([[$product, 3]], ['is_pickup' => true]);
    OrderSync::order($order->uuid);
    $so       = ($this->so)($order);
    $conflict = PalletSyncConflict::where('order_uuid', $order->uuid)->sole();

    $document = OrderView::document($so);
    expect(OrderView::row($so))->toBe(['id' => $order->public_id])
        ->and($document['order'])->toMatchArray(['uuid' => $order->uuid, 'id' => $order->public_id, 'status' => 'created'])
        ->and($document)->toMatchArray(['store' => 'Test store', 'is_pickup' => true, 'state' => 'conflict', 'is_started' => false])
        ->and($document['holds'])->toBe(['checkout' => 0, 'order' => 1])
        ->and($document['conflicts'])->toBe([['uuid' => $conflict->uuid, 'kind' => 'oversold', 'is_canceled' => false]])
        ->and(array_column($document['fields'], 'field'))->toBe(['lines', 'ship_to', 'status', 'tracking', 'payment'])
        ->and($document['fields'][3]['state'])->toBe('on_ship')
        ->and(Extensions::keyed(Extensions::SALES_DOCUMENT, $so)['storefront']['order']['uuid'])->toBe($order->uuid)
        ->and(Extensions::keyed(Extensions::SALES_ROWS, $so)['storefront'])->toBe(['id' => $order->public_id]);

    // every kind of entry reads as a sentence
    $entries = [
        ['created', 'created', []], ['noted', 'conflict', ['kind' => 'oversold']], ['noted', 'conflict', ['kind' => 'edited']], ['noted', 'conflict', ['kind' => 'unlinked']], ['noted', 'conflict', ['kind' => 'other']],
        ['noted', 'applied', []], ['noted', 'canceled', []], ['shipped', 'sent', []], ['delivered', 'sent', []], ['undone', 'sent', []], ['other', 'sent', []],
        ['resolved', 'second', []], ['resolved', 'backorder', []], ['resolved', 'cancel', []], ['resolved', 'keep', []], ['resolved', 'ask', []], ['resolved', 'other', []], ['noted', 'failed', ['why' => 'Broken']],
    ];
    PalletSyncLog::where('sales_order_uuid', $so->uuid)->delete();
    foreach ($entries as [$event, $result, $data]) {
        PalletSyncLog::create(['company_uuid' => $this->company, 'order_uuid' => $order->uuid, 'order_id' => $order->public_id, 'sales_order_uuid' => $so->uuid, 'event' => $event, 'result' => $result, 'data' => $data]);
    }
    $timeline = OrderView::timeline($so);
    expect(array_column($timeline, 'action'))->toBe([
        'Came from Storefront', 'Short of stock for Storefront', 'Changed on Storefront after picking started', 'Storefront added a product that is not linked', 'Differs from Storefront',
        'Storefront change applied', 'Canceled on Storefront', 'Storefront told it shipped', 'Storefront told it was delivered', 'Storefront told the shipment was undone', 'Storefront told',
        'Conflict resolved: ships from another warehouse', 'Conflict resolved: backordered', 'Conflict resolved: canceled and refunded on Storefront', 'Conflict resolved: Storefront changed back', 'Customer asked on Storefront', 'Conflict resolved', 'Storefront sync failed',
    ])->and($timeline[17]['why'])->toBe('Broken')->and($timeline[0]['meta'])->toBe(['order' => $order->public_id]);

    // the list filtered by its conflicts, and without
    $fine = ($this->order)([[($this->product)(5), 1]]);
    OrderSync::order($fine->uuid);
    expect(OrderView::filter(SalesOrder::query(), 'conflict')->pluck('uuid')->all())->toBe([$so->uuid])
        ->and(OrderView::filter(SalesOrder::query(), 'synced')->pluck('uuid')->all())->toBe([($this->so)($fine)->uuid]);

    // a sales order made in Pallet has nothing of a store
    $own = new SalesOrder(['channel' => 'manual', 'meta' => ['storefront' => ['order_id' => 'x']]]);
    expect(OrderView::row($own))->toBeNull()->and(OrderView::document($own))->toBeNull()->and(OrderView::timeline($own))->toBe([]);

    // nor does any where the sync is not set up
    config(['storefront.connection.db' => 'not-a-connection']);
    StoreMaps::flush();
    expect(OrderView::timeline($so))->toBe([])->and(OrderView::filter($query = SalesOrder::query(), 'conflict'))->toBe($query);
    config(['storefront.connection.db' => 'mysql']);
    StoreMaps::flush();
});

test('a linked product tells its story on its Activity tab', function () {
    $product = Product::create(['company_uuid' => $this->company, 'name' => 'Logged', 'sku' => 'L-' . Str::random(5), 'meta' => ['storefront' => ['log' => [['event' => 'linked', 'message' => 'Linked to Logged', 'at' => now()->toIso8601String()]]]]]);

    expect(Extensions::collect(Extensions::PRODUCT_TIMELINE, $product)->all())->toBe([['kind' => 'storefront', 'group' => 'storefront', 'id' => 'storefront-0', 'event' => 'linked', 'message' => 'Linked to Logged', 'by' => null, 'at' => $product->meta['storefront']['log'][0]['at']]]);
});
