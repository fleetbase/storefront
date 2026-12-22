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
use Fleetbase\Pallet\Support\Waves;
use Fleetbase\Storefront\Models\PalletOrderSync;
use Fleetbase\Storefront\Models\PalletSyncConflict;
use Fleetbase\Storefront\Models\PalletSyncLog;
use Fleetbase\Storefront\Support\Pallet\Conflicts;
use Fleetbase\Storefront\Support\Pallet\Extension;
use Fleetbase\Storefront\Support\Pallet\OrderSync;
use Fleetbase\Storefront\Support\Pallet\StatusBack;
use Fleetbase\Storefront\Support\Pallet\StoreMaps;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/*
 * The rarer ways of orders of a store in Pallet: what the sync does when something is missing, ended or fails, and every
 * way out of a conflict. The same store, products and orders as OrderSyncTest; no gateway is called and nobody is told.
 */

/** Stands in for Stripe's API: keeps what would have been refunded, and calls nobody. */
class SyncEdgesStripe implements Stripe\HttpClient\ClientInterface
{
    public static array $refunds = [];

    public function request($method, $absUrl, $headers, $params, $hasFile, $apiMode = 'v1', $maxNetworkRetries = null)
    {
        str_ends_with($absUrl, '/refunds') && static::$refunds[] = (int) $params['amount'];

        return [json_encode(['id' => 're_fake', 'object' => 'refund', 'status' => 'succeeded', 'amount' => (int) ($params['amount'] ?? 0)]), 200, []];
    }
}

function syncEdgesTables(): void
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

/** Notes on an order, which cancelling it on the store reads. */
function syncEdgesCommentsTable(): void
{
    Schema::hasTable('comments') || Schema::create('comments', function ($table) {
        $table->increments('id');
        foreach (['uuid', 'public_id', 'company_uuid', 'subject_uuid', 'subject_type', 'parent_comment_uuid', 'author_uuid', 'content', 'tags', 'meta'] as $column) {
            $table->text($column)->nullable();
        }
        $table->timestamps();
        $table->softDeletes();
    });
}

/** The core's chat, where a store asks its customer. */
function syncEdgesChatTables(): void
{
    $tables = [
        'chat_channels'     => ['uuid', 'public_id', 'company_uuid', 'created_by_uuid', 'name', 'slug', 'meta'],
        'chat_participants' => ['uuid', 'public_id', 'company_uuid', 'chat_channel_uuid', 'user_uuid', 'meta'],
        'chat_messages'     => ['uuid', 'public_id', 'company_uuid', 'chat_channel_uuid', 'sender_uuid', 'content', 'meta'],
        'chat_attachments'  => ['uuid', 'public_id', 'company_uuid', 'chat_channel_uuid', 'chat_message_uuid', 'sender_uuid', 'file_uuid'],
        'chat_receipts'     => ['uuid', 'public_id', 'company_uuid', 'chat_message_uuid', 'participant_uuid', 'read_at'],
        'chat_logs'         => ['uuid', 'public_id', 'company_uuid', 'chat_channel_uuid', 'initiator_uuid', 'event_type', 'content', 'status', 'subjects', 'meta'],
    ];
    foreach ($tables as $name => $columns) {
        Schema::hasTable($name) || Schema::create($name, function ($table) use ($columns) {
            $table->increments('id');
            foreach ($columns as $column) {
                $table->text($column)->nullable();
            }
            $table->timestamps();
            $table->softDeletes();
        });
    }
}

beforeEach(function () {
    config(['storefront.connection.db' => 'mysql', 'queue.default' => 'sync', 'cache.default' => 'array']);
    Stripe\ApiRequestor::setHttpClient(new SyncEdgesStripe());
    SyncEdgesStripe::$refunds = [];
    Mail::fake();
    Notification::fake();
    // what the sync reports is swallowed on purpose: kept here to be seen
    $this->reported = [];
    app(Illuminate\Contracts\Debug\ExceptionHandler::class)->reportable(function (Throwable $e) {
        $this->reported[] = $e;

        return false;
    });
    syncEdgesTables();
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
    // the lane's database outlives a test, and OrderSyncTest counts the tracking statuses it writes
    DB::table('tracking_statuses')->delete();
    expect(array_map(fn ($e) => $e->getMessage(), $this->reported ?? []))->toBe([]);
});

/* ── The sync itself ───────────────────────────────────────────────── */

test('what the store says is queued after the commit, and a sync that cannot even ask is reported, not thrown', function () {
    $product = ($this->product)(10);
    ($this->map)();
    $order = ($this->order)([[$product, 1]]);
    Illuminate\Support\Facades\Bus::fake();
    OrderSync::order($order->uuid);
    $job = Illuminate\Support\Facades\Bus::dispatched(Illuminate\Queue\CallQueuedClosure::class)->first();
    expect(($this->so)($order))->toBeNull();
    $job->closure->getClosure()();
    expect(($this->so)($order))->not->toBeNull();

    // its tables are on a connection that is gone
    config(['storefront.connection.db' => 'gone']);
    OrderSync::order($order->uuid);
    config(['storefront.connection.db' => 'mysql']);
    expect($this->reported)->toHaveCount(1);
    $this->reported = [];
});

test('without its tables the sync does nothing at all', function () {
    config(['storefront.connection.db' => 'gone']);
    StoreMaps::flush();
    OrderSync::sweep();
    OrderSync::order((string) Str::uuid());
    config(['storefront.connection.db' => 'mysql']);
    StoreMaps::flush();
    expect(StoreMaps::ready())->toBeTrue()->and($this->reported)->toBe([]);
});

test('a job that fails, and a failure that cannot be written down either, are both reported', function () {
    $product = ($this->product)(10);
    ($this->map)();
    $order = ($this->order)([[$product, 1]]);
    SalesOrder::creating(fn () => config('sync-edges.fail') ? throw new LogicException('no sales order') : null);
    PalletSyncLog::creating(fn () => config('sync-edges.fail') ? throw new LogicException('no log') : null);
    config(['sync-edges.fail' => true]);
    OrderSync::attempt($order->uuid, 'reconcile');
    config(['sync-edges.fail' => false]);
    expect(array_map(fn ($e) => $e->getMessage(), $this->reported))->toBe(['no sales order', 'no log']);
    $this->reported = [];

    // a checkout's job has no order to write it on
    OrderSync::attempt($order->uuid, 'notAJob');
    expect($this->reported)->toHaveCount(1)->and(PalletSyncLog::where('order_uuid', $order->uuid)->where('result', 'failed')->count())->toBe(0);
    $this->reported = [];
});

test('a checkout that is not there holds nothing, and a hold an order took over is not let go when it runs out', function () {
    OrderSync::holdFor((string) Str::uuid());
    $product  = ($this->product)(5);
    ($this->map)();
    $checkout = ($this->checkout)([[$product, 2]]);
    OrderSync::checkout($checkout->uuid);
    PalletOrderSync::create(['company_uuid' => $this->company, 'order_uuid' => (string) Str::uuid(), 'checkout_uuid' => $checkout->uuid, 'state' => 'new', 'tries' => 0]);
    $this->travel(31)->minutes();

    expect(OrderSync::expire())->toBe(0)->and(($this->held)($product->mine))->toBe(2);
});

test('a hold that cannot be let go when it runs out is reported, and tried no more', function () {
    $product  = ($this->product)(5);
    ($this->map)();
    $checkout = ($this->checkout)([[$product, 2]]);
    OrderSync::checkout($checkout->uuid);
    $this->travel(31)->minutes();
    InventoryReservation::updating(fn () => config('sync-edges.fail') ? throw new LogicException('locked') : null);
    config(['sync-edges.fail' => true]);
    expect(OrderSync::expire())->toBe(0)->and(array_map(fn ($e) => $e->getMessage(), $this->reported))->toBe(['locked']);
    config(['sync-edges.fail' => false]);
    $this->reported = [];
});

test('orders that are not a store\'s own sales are left alone, and a cart over several stores syncs each store\'s order', function () {
    expect(OrderSync::reconcile((string) Str::uuid()))->toBeNull();
    $product = ($this->product)(10);
    ($this->map)();
    $review  = ($this->order)([[$product, 1]], ['app_review' => true]);
    $booking = ($this->order)([[$product, 1]], ['is_booking' => true]);
    $plain   = ($this->row)('orders', ['type' => 'default', 'status' => 'created', 'meta' => ['total' => 100]]);
    expect(OrderSync::reconcile($review->uuid))->toBeNull()->and(OrderSync::reconcile($booking->uuid))->toBeNull()->and(OrderSync::reconcile($plain->uuid))->toBeNull();

    $one    = ($this->order)([[$product, 1]]);
    $two    = ($this->order)([[$product, 2]]);
    $master = ($this->row)('orders', ['type' => 'storefront', 'status' => 'created', 'meta' => ['is_master_order' => true, 'related_orders' => [$one->public_id, $two->public_id]]]);
    expect(OrderSync::reconcile($master->uuid))->toBeNull()->and(($this->so)($one))->not->toBeNull()->and(($this->so)($two))->not->toBeNull();
});

test('an order canceled before it became a sales order lets its checkout go, once', function () {
    $product  = ($this->product)(5);
    ($this->map)();
    $checkout = ($this->checkout)([[$product, 2]]);
    OrderSync::checkout($checkout->uuid);
    $order = ($this->order)([[$product, 2]], [], $checkout);
    ($this->cancel)($order);
    OrderSync::reconcile($order->uuid);
    OrderSync::reconcile($order->uuid);

    expect(($this->so)($order))->toBeNull()->and(($this->held)($product->mine))->toBe(0)
        ->and(PalletOrderSync::where('order_uuid', $order->uuid)->value('state'))->toBe('canceled')
        ->and(PalletSyncLog::where('order_uuid', $order->uuid)->where('result', 'not_created')->count())->toBe(1);
});

test('an order of nothing Pallet sells makes no sales order', function () {
    ($this->map)();
    $payload = ($this->row)('payloads', ['type' => 'storefront']);
    ($this->row)('entities', ['payload_uuid' => $payload->uuid, 'name' => 'Gift wrap', 'meta' => ['quantity' => 1]]);
    $order = ($this->row)('orders', ['type' => 'storefront', 'status' => 'created', 'payload_uuid' => $payload->uuid, 'created_at' => now()->addSecond(), 'meta' => ['storefront_id' => $this->store->public_id, 'total' => 500, 'currency' => 'SGD', 'gateway' => 'cash']]);
    OrderSync::reconcile($order->uuid);

    expect(($this->so)($order))->toBeNull()->and(PalletOrderSync::where('order_uuid', $order->uuid)->value('state'))->toBe('new');
});

test('a store that does not convert orders leaves them to be allocated by hand', function () {
    $product = ($this->product)(10);
    ($this->map)(['convert' => false]);
    $order = ($this->order)([[$product, 2]]);
    OrderSync::reconcile($order->uuid);

    expect(OrderAllocation::holdsOf(($this->so)($order))->sum('quantity'))->toBe(0)->and(PalletOrderSync::where('order_uuid', $order->uuid)->value('state'))->toBe('synced');
});

test('allocating that is refused is written down, and a database that fails is not', function () {
    $product = ($this->product)(10);
    ($this->map)();
    InventoryReservation::creating(fn () => match (config('sync-edges.refuse')) {
        'refused'  => throw new RuntimeException('The warehouse is counting.'),
        'database' => throw new Illuminate\Database\QueryException('mysql', 'insert', [], new Exception('gone')),
        default    => null,
    });
    config(['sync-edges.refuse' => 'refused']);
    $refused = ($this->order)([[$product, 2]]);
    OrderSync::reconcile($refused->uuid);
    expect(PalletSyncLog::where('order_uuid', $refused->uuid)->where('result', 'created')->first()->data['why'])->toBe('The warehouse is counting.');

    config(['sync-edges.refuse' => 'database']);
    $failed = ($this->order)([[$product, 2]]);
    expect(fn () => OrderSync::reconcile($failed->uuid))->toThrow(Illuminate\Database\QueryException::class);
    config(['sync-edges.refuse' => null]);
    expect(($this->so)($failed))->toBeNull();
});

test('a sales order that ended stays as it is, also when the store cancels the order again', function () {
    $product = ($this->product)(10);
    ($this->map)();
    $done  = ($this->order)([[$product, 1]]);
    $twice = ($this->order)([[$product, 1]]);
    OrderSync::reconcile($done->uuid);
    OrderSync::reconcile($twice->uuid);
    SalesOrder::where('uuid', ($this->so)($done)->uuid)->update(['status' => 'closed']);
    ($this->edit)($done, [3]);
    OrderSync::reconcile($done->uuid);
    expect((int) ($this->so)($done)->items[0]->quantity)->toBe(1);

    ($this->cancel)($twice);
    OrderSync::reconcile($twice->uuid);
    OrderSync::reconcile($twice->uuid);
    expect(($this->so)($twice)->status)->toBe('cancelled')->and(PalletSyncLog::where('order_uuid', $twice->uuid)->where('result', 'canceled')->count())->toBe(1);
});

test('a product added on the store that Pallet does not know stops the sales order there', function () {
    $product  = ($this->product)(10);
    $stranger = ($this->product)(10, false);
    ($this->map)();
    $order = ($this->order)([[$product, 1]]);
    OrderSync::reconcile($order->uuid);
    ($this->row)('entities', ['payload_uuid' => $order->payload_uuid, 'name' => $stranger->sold->name, 'meta' => ['product_id' => $stranger->sold->public_id, 'quantity' => 1, 'subtotal' => 1000, 'variants' => [], 'addons' => []]]);
    OrderSync::reconcile($order->uuid);

    expect(PalletSyncConflict::where('order_uuid', $order->uuid)->sole()->kind)->toBe('unlinked')->and(PalletOrderSync::where('order_uuid', $order->uuid)->value('state'))->toBe('conflict');
});

test('the sweep reports what breaks it', function () {
    ($this->map)();
    Fleetbase\Storefront\Models\PalletStoreMap::retrieved(fn () => config('sync-edges.fail') ? throw new LogicException('maps') : null);
    config(['sync-edges.fail' => true]);
    OrderSync::sweep();
    config(['sync-edges.fail' => false]);
    expect(array_map(fn ($e) => $e->getMessage(), $this->reported))->toBe(['maps']);
    $this->reported = [];
});

/* ── Conflicts ─────────────────────────────────────────────────────── */

test('conflicts are listed, found, shown once resolved, and a link with nothing to link says nothing', function () {
    $product = ($this->product)(0);
    ($this->map)();
    $order = ($this->order)([[$product, 2]]);
    OrderSync::reconcile($order->uuid);
    $conflict = PalletSyncConflict::where('order_uuid', $order->uuid)->sole();
    Conflicts::linked(null);

    expect(Conflicts::find($conflict->uuid)->uuid)->toBe($conflict->uuid)
        ->and(fn () => Conflicts::find((string) Str::uuid()))->toThrow(RuntimeException::class, 'could not be found');
    // a part of the order's id: SQLite does not read MySQL's escaped `_` in LIKE
    $open = Conflicts::rows('open', Str::after($order->public_id, '_'));
    expect($open['open'])->toBe(1)->and($open['rows'][0]['sales_order']['number'])->toBe(($this->so)($order)->order_number)->and($open['rows'][0]['resolved_by'])->toBeNull();

    $user = (string) Str::uuid();
    DB::table('users')->insert(['uuid' => $user, 'company_uuid' => $this->company, 'name' => 'Resolver', 'type' => 'user']);
    session(['user' => $user]);
    Conflicts::resolve($conflict, ['how' => 'backorder']);
    session(['user' => null]);
    $resolved = Conflicts::rows('resolved');
    expect($resolved['resolved'])->toBe(1)->and($resolved['rows'][0]['resolved_by'])->toBe('Resolver')
        ->and(Conflicts::show($conflict->fresh()))->not->toHaveKey('lines')
        ->and(fn () => Conflicts::resolve($conflict->fresh(), ['how' => 'shrug']))->toThrow(RuntimeException::class, 'Choose how');
});

test('an order short of all it asked for is refunded whole, and the checkout and who took the units are told', function () {
    $product = ($this->product)(2);
    ($this->map)();
    $first = ($this->order)([[$product, 2]]);
    OrderSync::reconcile($first->uuid);
    $this->travel(1)->minutes();
    $checkout = ($this->checkout)([[$product, 3]]);
    OrderSync::checkout($checkout->uuid);
    $this->travel(1)->minutes();
    $order = ($this->order)([[$product, 3]], [], $checkout);
    OrderSync::reconcile($order->uuid);
    $conflict = PalletSyncConflict::where('order_uuid', $order->uuid)->sole();
    $show     = Conflicts::show($conflict);

    expect(array_column($show['events'], 'kind'))->toContain('checkout')
        ->and($show['refund']['is_whole'])->toBeTrue()->and($show['refund']['amount'])->toBe(3500);
});

test('another order that took the units is named', function () {
    $product = ($this->product)(2);
    ($this->map)();
    $first = ($this->order)([[$product, 2]]);
    OrderSync::reconcile($first->uuid);
    $this->travel(1)->minutes();
    $order = ($this->order)([[$product, 1]]);
    OrderSync::reconcile($order->uuid);
    $show = Conflicts::show(PalletSyncConflict::where('order_uuid', $order->uuid)->sole());

    expect(collect($show['events'])->firstWhere('kind', 'taken')['order']['number'])->toBe(($this->so)($first)->order_number);
});

test('the sweep closes oversold conflicts of sales orders that ended or are no longer short', function () {
    $product = ($this->product)(0);
    ($this->map)();
    $ended = ($this->order)([[$product, 1]]);
    $open  = ($this->order)([[$product, 1]]);
    OrderSync::reconcile($ended->uuid);
    OrderSync::reconcile($open->uuid);
    SalesOrder::where('uuid', ($this->so)($ended)->uuid)->update(['status' => 'cancelled']);
    Conflicts::sweep();

    expect(PalletSyncConflict::where('order_uuid', $ended->uuid)->value('resolution'))->toBe('in_stock')
        ->and(PalletOrderSync::where('order_uuid', $ended->uuid)->value('state'))->toBe('synced')
        ->and(PalletSyncConflict::where('order_uuid', $open->uuid)->value('status'))->toBe('open');
});

test('decided in Pallet already: nothing is left to refund, and canceling is refused', function () {
    $product = ($this->product)(1);
    ($this->map)();
    $order = ($this->order)([[$product, 3]]);
    OrderSync::reconcile($order->uuid);
    $so = ($this->so)($order);
    Fleetbase\Pallet\Support\Backorders::decide($so, $so->items[0], ['kind' => 'partial']);
    $conflict = PalletSyncConflict::where('order_uuid', $order->uuid)->sole();

    expect(Conflicts::show($conflict)['refund'])->toBeNull()
        ->and(fn () => Conflicts::resolve($conflict, ['how' => 'cancel', 'confirm_amount' => 0]))->toThrow(RuntimeException::class, 'Nothing is short any more');
});

test('another warehouse that has too little is refused, and a backorder the customer is to hear of is told', function () {
    $product = ($this->product)(1);
    ($this->stock)($product->mine, $this->other, 1);
    ($this->map)();
    $contact = ($this->row)('contacts', ['name' => 'Ada', 'email' => 'ada@example.com', 'type' => 'customer']);
    $order   = ($this->order)([[$product, 4]]);
    DB::table('orders')->where('uuid', $order->uuid)->update(['customer_uuid' => $contact->uuid, 'customer_type' => Fleetbase\FleetOps\Models\Contact::class]);
    OrderSync::reconcile($order->uuid);
    $conflict = PalletSyncConflict::where('order_uuid', $order->uuid)->sole();

    expect(fn () => Conflicts::resolve($conflict, ['how' => 'second']))->toThrow(RuntimeException::class, 'Choose the warehouse')
        ->and(fn () => Conflicts::resolve($conflict, ['how' => 'second', 'warehouse_uuid' => $this->other->uuid]))->toThrow(RuntimeException::class, 'not enough');
    Conflicts::resolve($conflict, ['how' => 'backorder', 'tell' => true, 'message' => 'Back next week']);
    Notification::assertSentTimes(Fleetbase\Storefront\Notifications\StorefrontOrderActivity::class, 1);
});

test('a product linked without telling the order is made when somebody tries again', function () {
    $product = ($this->product)(10, false);
    ($this->map)();
    $order = ($this->order)([[$product, 2]]);
    OrderSync::reconcile($order->uuid);
    $conflict = PalletSyncConflict::where('order_uuid', $order->uuid)->sole();
    DB::table('pallet_products')->where('uuid', $product->mine->uuid)->update(['storefront_product_uuid' => $product->sold->uuid]);

    expect(Conflicts::resolve($conflict, ['how' => 'retry'])->status)->toBe('resolved')->and(($this->so)($order))->not->toBeNull();
});

test('units that shipped already cannot be taken off, by the preview or by applying', function () {
    $product = ($this->product)(10);
    ($this->map)();
    $order = ($this->order)([[$product, 2]]);
    OrderSync::reconcile($order->uuid);
    $so = ($this->pick)(($this->so)($order));
    $so->items[0]->update(['quantity_fulfilled' => 2]);
    ($this->edit)($order, [1]);
    OrderSync::reconcile($order->uuid);
    $conflict = PalletSyncConflict::where('order_uuid', $order->uuid)->sole();

    expect(Conflicts::show($conflict)['apply_refusal'])->toContain('have shipped already')
        ->and(fn () => Conflicts::resolve($conflict, ['how' => 'apply']))->toThrow(RuntimeException::class, 'have shipped already');
});

test('keeping what Pallet has when the store already says the same changes nothing', function () {
    $product = ($this->product)(10);
    ($this->map)();
    $order = ($this->order)([[$product, 2]], ['gateway' => 'cash']);
    OrderSync::reconcile($order->uuid);
    ($this->pick)(($this->so)($order));
    ($this->edit)($order, [1]);
    OrderSync::reconcile($order->uuid);
    ($this->edit)($order, [2]);

    expect(fn () => Conflicts::resolve(PalletSyncConflict::where('order_uuid', $order->uuid)->sole(), ['how' => 'keep', 'confirm_amount' => 0]))->toThrow(RuntimeException::class, 'Nothing would change');
});

test('keeping a line the store took off brings it back as it was sold', function () {
    $one = ($this->product)(10);
    $two = ($this->product)(10);
    ($this->map)();
    $order = ($this->order)([[$one, 1], [$two, 1]], ['gateway' => 'cash']);
    OrderSync::reconcile($order->uuid);
    ($this->pick)(($this->so)($order));
    ($this->edit)($order, [1, 0]);
    OrderSync::reconcile($order->uuid);
    $keep = Conflicts::show(PalletSyncConflict::where('order_uuid', $order->uuid)->sole())['keep'];

    expect(collect($keep['items'])->firstWhere('product', $two->sold->public_id))->toMatchArray(['quantity' => 1, 'variants' => [], 'addons' => []]);
});

test('a sales order that fails once the store was changed back is tried again', function () {
    $product = ($this->product)(10);
    ($this->map)();
    $order = ($this->order)([[$product, 2]], ['gateway' => 'cash']);
    OrderSync::reconcile($order->uuid);
    ($this->pick)(($this->so)($order));
    ($this->edit)($order, [1]);
    DB::table('payloads')->where('uuid', $order->payload_uuid)->update(['cod_amount' => 1500]);
    OrderSync::reconcile($order->uuid);
    $conflict = PalletSyncConflict::where('order_uuid', $order->uuid)->sole();

    SalesOrder::saving(fn () => config('sync-edges.fail') ? throw new LogicException('sales order is locked') : null);
    config(['sync-edges.fail' => true]);
    Conflicts::resolve($conflict, ['how' => 'keep', 'confirm_amount' => 1000]);
    config(['sync-edges.fail' => false]);
    expect($conflict->fresh()->resolution)->toBe('keep')->and(PalletOrderSync::where('order_uuid', $order->uuid)->value('state'))->toBe('failed')
        ->and(PalletSyncLog::where('order_uuid', $order->uuid)->where('result', 'failed')->latest('id')->first()->data['why'])->toBe('Something went wrong. It is tried again.')
        ->and(array_map(fn ($e) => $e->getMessage(), $this->reported))->toContain('sales order is locked');
    $this->reported = [];
});

test('applying an edit the customer was asked about lets the order ship again, and opens the carton it was packed in', function () {
    $product = ($this->product)(10);
    ($this->map)();
    $order = ($this->order)([[$product, 2]]);
    OrderSync::reconcile($order->uuid);
    $so = ($this->pick)(($this->so)($order));
    Fleetbase\Pallet\Support\Packing::start($so);
    $carton = Fleetbase\Pallet\Support\Packing::packages($so)->first();
    Fleetbase\Pallet\Support\Packing::set($so->fresh(), $carton->uuid, "{$product->mine->uuid}||", 2);
    $carton->update(['status' => 'closed']);
    ($this->edit)($order, [1]);
    OrderSync::reconcile($order->uuid);
    $conflict = PalletSyncConflict::where('order_uuid', $order->uuid)->sole();
    Selling::hold(($this->so)($order), 'Waiting for the customer');
    $conflict->update(['data' => array_merge((array) $conflict->data, ['asked_at' => now()->toIso8601String()])]);

    Conflicts::resolve($conflict, ['how' => 'apply']);
    expect(($this->so)($order)->on_hold_at)->toBeNull()->and($carton->fresh()->status)->toBe('open');
});

test('asking the customer needs a question and a chat', function () {
    $product = ($this->product)(10);
    ($this->map)();
    $order = ($this->order)([[$product, 2]]);
    OrderSync::reconcile($order->uuid);
    ($this->pick)(($this->so)($order));
    ($this->edit)($order, [1]);
    OrderSync::reconcile($order->uuid);
    $conflict = PalletSyncConflict::where('order_uuid', $order->uuid)->sole();

    expect(fn () => Conflicts::resolve($conflict, ['how' => 'ask', 'message' => ' ']))->toThrow(RuntimeException::class, 'Write what to ask')
        ->and(fn () => Conflicts::resolve($conflict, ['how' => 'ask', 'message' => 'One or two?']))->toThrow(RuntimeException::class, 'no chat');

    // somebody of the store asks in the order's chat, and the order waits for the answer
    syncEdgesChatTables();
    $user = (string) Str::uuid();
    DB::table('users')->insert(['uuid' => $user, 'company_uuid' => $this->company, 'name' => 'Packer', 'type' => 'user']);
    DB::table('company_users')->insert(['uuid' => (string) Str::uuid(), 'company_uuid' => $this->company, 'user_uuid' => $user]);
    allow('update sales-order', $user);
    session(['user' => $user]);
    Conflicts::resolve($conflict, ['how' => 'ask', 'message' => 'One or two?']);
    session(['user' => null]);

    expect($conflict->fresh()->data['asked_text'])->toBe('One or two?')->and(($this->so)($order)->on_hold_at)->not->toBeNull()
        ->and(DB::table('chat_messages')->value('content'))->toBe('One or two?')
        ->and(Conflicts::show($conflict->fresh())['asked']['text'])->toBe('One or two?');
});

test('canceling every unit cancels the order on the store', function () {
    $product = ($this->product)(0);
    ($this->map)();
    $order = ($this->order)([[$product, 3]], ['gateway' => 'cash']);
    syncEdgesCommentsTable();
    OrderSync::reconcile($order->uuid);
    $conflict = PalletSyncConflict::where('order_uuid', $order->uuid)->sole();
    $refund   = Conflicts::show($conflict)['refund'];
    Conflicts::resolve($conflict, ['how' => 'cancel', 'confirm_amount' => $refund['amount'], 'settlement' => $refund['method']]);

    expect(DB::table('orders')->where('uuid', $order->uuid)->value('status'))->toBe('canceled')->and(($this->so)($order)->status)->toBe('cancelled');
});

test('an order the store will not cancel any more keeps its conflict', function () {
    $product = ($this->product)(0);
    ($this->map)();
    $order = ($this->order)([[$product, 3]], ['gateway' => 'cash']);
    syncEdgesCommentsTable();
    OrderSync::reconcile($order->uuid);
    $conflict = PalletSyncConflict::where('order_uuid', $order->uuid)->sole();
    $refund   = Conflicts::show($conflict)['refund'];
    DB::table('orders')->where('uuid', $order->uuid)->update(['status' => 'completed']);

    expect(fn () => Conflicts::resolve($conflict, ['how' => 'cancel', 'confirm_amount' => $refund['amount']]))->toThrow(RuntimeException::class, 'already completed')
        ->and($conflict->fresh()->status)->toBe('open');
});

/* ── Back to the store ─────────────────────────────────────────────── */

test('the address the order goes to is the sales order\'s', function () {
    $product = ($this->product)(10);
    ($this->map)();
    $order = ($this->order)([[$product, 1]]);
    $place = ($this->row)('places', ['name' => 'Home', 'street1' => '1 Test Road', 'city' => 'Singapore', 'country' => 'SG']);
    DB::table('payloads')->where('uuid', $order->payload_uuid)->update(['dropoff_uuid' => $place->uuid]);
    OrderSync::reconcile($order->uuid);

    expect(data_get(($this->so)($order)->ship_to, 'line'))->toBe('1 Test Road');
});

test('a delivery goes back to the store, a cart over several stores is delivered as one, and what is not the store\'s is left alone', function () {
    $product = ($this->product)(10);
    ($this->map)();
    $order = ($this->order)([[$product, 2]]);
    // the store's delivery steps, which say what completed is
    $config = ($this->row)('order_configs', ['name' => 'Storefront', 'key' => 'storefront', 'namespace' => 'system:order-config:storefront', 'flow' => []]);
    DB::table('orders')->where('uuid', $order->uuid)->update(['order_config_uuid' => $config->uuid]);
    OrderSync::reconcile($order->uuid);
    $so = ($this->so)($order);
    $so->items[0]->update(['quantity_fulfilled' => 2]);
    $shipment = Shipment::create(['company_uuid' => $this->company, 'sales_order_uuid' => $so->uuid, 'warehouse_uuid' => $this->warehouse->uuid, 'number' => 'SH-D1', 'status' => 'delivered', 'method' => 'carrier', 'carrier' => 'Ninja Van', 'tracking_number' => 'NV9', 'posted_at' => now(), 'delivered_at' => now()]);
    StatusBack::shipment($shipment, 'shipped');
    StatusBack::shipment($shipment, 'delivered');
    $meta = json_decode(DB::table('orders')->where('uuid', $order->uuid)->value('meta'), true);
    expect(data_get($meta, 'pallet.status'))->toBe('delivered')->and(data_get($meta, 'pallet.shipments.0.delivered_at'))->not->toBeNull()
        ->and(PalletSyncLog::where('order_uuid', $order->uuid)->where('event', 'delivered')->value('result'))->toBe('sent');

    $master = ($this->row)('orders', ['type' => 'storefront', 'status' => 'created', 'meta' => ['is_master_order' => true]]);
    DB::table('orders')->where('uuid', $order->uuid)->update(['meta' => json_encode($meta + ['master_order_id' => $master->public_id])]);
    expect(StatusBack::delivery($so, $shipment)->uuid)->toBe($master->uuid);

    $manual = SalesOrder::create(['company_uuid' => $this->company, 'warehouse_uuid' => $this->warehouse->uuid, 'status' => 'draft']);
    expect(StatusBack::credits(new SalesReturn(['company_uuid' => $this->company, 'sales_order_uuid' => $manual->uuid])))->toBe([]);
    ($this->cancel)($order);
    StatusBack::shipment($shipment, 'undone');
    expect(PalletSyncLog::where('order_uuid', $order->uuid)->where('event', 'undone')->count())->toBe(0);
});

test('a status the store cannot take is written down as failed', function () {
    $product = ($this->product)(10);
    ($this->map)();
    $order = ($this->order)([[$product, 1]]);
    OrderSync::reconcile($order->uuid);
    $so       = ($this->so)($order);
    $shipment = Shipment::create(['company_uuid' => $this->company, 'sales_order_uuid' => $so->uuid, 'warehouse_uuid' => $this->warehouse->uuid, 'number' => 'SH-X1', 'status' => 'shipped', 'method' => 'carrier', 'posted_at' => now()]);
    PalletOrderSync::updating(fn () => config('sync-edges.fail') ? throw new LogicException('order is locked') : null);
    config(['sync-edges.fail' => true]);
    StatusBack::shipment($shipment, 'shipped');
    config(['sync-edges.fail' => false]);

    expect(PalletSyncLog::where('order_uuid', $order->uuid)->where('event', 'shipped')->value('result'))->toBe('failed')->and(array_map(fn ($e) => $e->getMessage(), $this->reported))->toBe(['order is locked']);
    $this->reported = [];
});
