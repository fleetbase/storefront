<?php

use Fleetbase\Pallet\Models\BinLocation;
use Fleetbase\Pallet\Models\Inventory;
use Fleetbase\Pallet\Models\InventoryReservation;
use Fleetbase\Pallet\Models\Product;
use Fleetbase\Pallet\Models\ProductVariant;
use Fleetbase\Pallet\Models\Warehouse;
use Fleetbase\Storefront\Http\Controllers\Pallet\InventoryController;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use Symfony\Component\HttpKernel\Exception\HttpException;

/*
 * What carts, checkouts and orders read and hold of a store's stock in Pallet (pallet/int/v1/storefront/inventory).
 * The controller is called as the router would, with the company in the session.
 */

/** A request as the route would give it. */
function inventoryLaneRequest(array $input = [], string $method = 'POST'): Request
{
    return Request::create('/pallet/int/v1/storefront/inventory', $method, $input);
}

/** What a controller answered, as the client reads it. */
function inventoryLaneBody($response, ?Request $request = null): array
{
    $response = $response instanceof JsonResponse ? $response : $response->toResponse($request ?? inventoryLaneRequest());

    return [$response->getStatusCode(), json_decode($response->getContent(), true)];
}

beforeEach(function () {
    config(['storefront.connection.db' => 'mysql', 'queue.default' => 'sync', 'cache.default' => 'array']);
    $this->company = (string) Str::uuid();
    session(['company' => $this->company, 'user' => null]);
    $this->controller = app(InventoryController::class);
    $this->warehouse  = Warehouse::create(['company_uuid' => $this->company, 'name' => 'Store DC', 'code' => 'S' . Str::random(6), 'status' => 'active']);
    $this->other      = Warehouse::create(['company_uuid' => $this->company, 'name' => 'Cold Store', 'code' => 'C' . Str::random(6), 'status' => 'active']);
    $this->stock      = function (Product $product, int $units, ?ProductVariant $variant = null, ?Warehouse $where = null) {
        $where ??= $this->warehouse;
        $bin = BinLocation::create(['company_uuid' => $this->company, 'warehouse_uuid' => $where->uuid, 'bin_number' => 'P-' . Str::random(5), 'status' => 'active']);

        return Inventory::create(['company_uuid' => $this->company, 'product_uuid' => $product->uuid, 'variant_uuid' => $variant?->uuid, 'warehouse_uuid' => $where->uuid, 'bin_location_uuid' => $bin->uuid, 'quantity' => $units, 'reserved_quantity' => 0, 'available_quantity' => $units, 'status' => 'active']);
    };
    $this->product = function (array $values = [], int $units = 10) {
        $product = Product::create($values + ['company_uuid' => $this->company, 'name' => 'Bracket ' . Str::random(4), 'sku' => 'B-' . Str::random(6), 'barcode' => 'BC-' . Str::random(6), 'storefront_product_uuid' => (string) Str::uuid()]);
        $units > 0 && ($this->stock)($product, $units);

        return $product;
    };
    $this->variant = fn (Product $product, array $values = []) => ProductVariant::create($values + ['company_uuid' => $this->company, 'product_uuid' => $product->uuid, 'name' => 'Large', 'sku' => 'V-' . Str::random(6)]);
});

test('resolving finds a product by its link, its id, its SKU or its barcode, and a variant the same ways', function () {
    $product = ($this->product)(['reorder_point' => 20, 'reorder_quantity' => 5, 'has_variants' => true]);
    $variant = ($this->variant)($product, ['storefront_variant_uuid' => (string) Str::uuid()]);
    ($this->stock)($product, 4, $variant);

    // nothing to go by, or nothing found
    expect(inventoryLaneBody($this->controller->resolve(inventoryLaneRequest([], 'GET'))))->toBe([200, ['product' => null, 'variant' => null]])
        ->and(inventoryLaneBody($this->controller->resolve(inventoryLaneRequest(['sku' => 'nope'], 'GET')))[1]['product'])->toBeNull();

    // by the link, without a variant: every row of the product counts
    [$status, $body] = inventoryLaneBody($this->controller->resolve(inventoryLaneRequest(['storefront_product_uuid' => $product->storefront_product_uuid, 'storefront_store_uuid' => 'store-1'], 'GET')));
    expect($status)->toBe(200)->and($body['variant'])->toBeNull()
        ->and($body['inventory_summary'])->toMatchArray(['product_uuid' => $product->uuid, 'total_quantity' => 14, 'available_quantity' => 14, 'out_of_stock' => false, 'low_stock' => true, 'reorder_point' => 20, 'reorder_quantity' => 5, 'storefront_store_uuid' => 'store-1']);

    // by SKU, its variant by SKU; by barcode, its variant by the store's link; by id, its variant by id
    $bySku = inventoryLaneBody($this->controller->resolve(inventoryLaneRequest(['sku' => $product->sku, 'variant_sku' => $variant->sku], 'GET')))[1];
    expect($bySku['inventory_summary']['variant_uuid'])->toBe($variant->uuid)->and($bySku['inventory_summary']['available_quantity'])->toBe(4);
    $byBarcode = inventoryLaneBody($this->controller->resolve(inventoryLaneRequest(['barcode' => $product->barcode, 'storefront_variant_uuid' => $variant->storefront_variant_uuid], 'GET')))[1];
    expect($byBarcode['inventory_summary']['storefront_variant_uuid'])->toBe($variant->storefront_variant_uuid);
    $byId = inventoryLaneBody($this->controller->resolve(inventoryLaneRequest(['product' => $product->public_id, 'variant' => $variant->uuid, 'warehouse_uuid' => $this->other->uuid], 'GET')))[1];
    expect($byId['inventory_summary']['total_quantity'])->toBe(0)->and($byId['inventory_summary']['out_of_stock'])->toBeTrue();

    // a variant asked for that is not there
    [$status, $body] = inventoryLaneBody($this->controller->resolve(inventoryLaneRequest(['product_uuid' => $product->uuid, 'variant_sku' => 'nope'], 'GET')));
    expect($status)->toBe(404)->and($body['message'])->toBe('No linked Pallet variant was found.')->and($body['inventory_summary'])->toBeNull();
});

test('linking a product to the store, with its variants, refuses what is missing or taken', function () {
    $product   = ($this->product)(['storefront_product_uuid' => null]);
    $taken     = ($this->product)();
    $one       = ($this->variant)($product);
    $two       = ($this->variant)($product, ['storefront_variant_uuid' => 'sv-old']);
    $elsewhere = ($this->variant)($taken, ['storefront_variant_uuid' => 'sv-taken']);
    $link      = fn (array $input) => inventoryLaneBody($this->controller->link(inventoryLaneRequest($input)));

    expect($link([]))->toBe([422, ['errors' => ['A Pallet product UUID is required to link inventory.']]])
        ->and($link(['product' => $product->uuid]))->toBe([422, ['errors' => ['A Storefront product UUID is required to link inventory.']]])
        ->and($link(['product' => $product->uuid, 'storefront_product_uuid' => $taken->storefront_product_uuid]))->toBe([409, ['errors' => ['This Storefront product is already linked to another Pallet product.']]])
        ->and($link(['product' => $product->uuid, 'storefront_product_uuid' => 'sp-1', 'variant_uuid' => $one->uuid]))->toBe([422, ['errors' => ['A Storefront variant UUID is required to link a Pallet variant.']]])
        ->and($link(['product' => $product->uuid, 'storefront_product_uuid' => 'sp-1', 'variants' => ['not a link']]))->toBe([422, ['errors' => ['Each Storefront variant link must be an object.']]])
        ->and($link(['product' => $product->uuid, 'storefront_product_uuid' => 'sp-1', 'variants' => [['storefront_variant_uuid' => 'sv-1']]]))->toBe([422, ['errors' => ['Each variant link requires a Pallet variant UUID.']]])
        ->and($link(['product' => $product->uuid, 'storefront_product_uuid' => 'sp-1', 'variants' => [['variant' => $one->uuid, 'storefront_variant_uuid' => $elsewhere->storefront_variant_uuid]]]))->toBe([409, ['errors' => ['This Storefront variant is already linked to another Pallet variant.']]])
        // nothing of a refused link is kept
        ->and($product->fresh()->storefront_product_uuid)->toBeNull();

    // the variants as a list: one linked, one let go
    [$status] = $link(['pallet_product_uuid' => $product->uuid, 'storefront_product_uuid' => 'sp-1', 'variants' => [['pallet_variant_uuid' => $one->uuid, 'storefront_variant_uuid' => 'sv-1'], ['variant_uuid' => $two->public_id]]]);
    expect($status)->toBe(200)->and($product->fresh()->storefront_product_uuid)->toBe('sp-1')->and($one->fresh()->storefront_variant_uuid)->toBe('sv-1')->and($two->fresh()->storefront_variant_uuid)->toBeNull();

    // one variant on its own
    [$status] = $link(['product_uuid' => $product->uuid, 'storefront_product_uuid' => 'sp-1', 'pallet_variant_uuid' => $two->uuid, 'storefront_variant_uuid' => 'sv-2']);
    expect($status)->toBe(200)->and($two->fresh()->storefront_variant_uuid)->toBe('sv-2');
});

test('unlinking lets go of the product and its variants, found by either side', function () {
    $product = ($this->product)(['storefront_product_uuid' => 'sp-9']);
    $variant = ($this->variant)($product, ['storefront_variant_uuid' => 'sv-9']);

    expect(inventoryLaneBody($this->controller->unlink(inventoryLaneRequest())))->toBe([422, ['errors' => ['A Pallet product UUID or Storefront product UUID is required to unlink inventory.']]]);

    [$status] = inventoryLaneBody($this->controller->unlink(inventoryLaneRequest(['storefront_product_uuid' => 'sp-9'])));
    expect($status)->toBe(200)->and($product->fresh()->storefront_product_uuid)->toBeNull()->and($variant->fresh()->storefront_variant_uuid)->toBeNull();

    $product->update(['storefront_product_uuid' => 'sp-10']);
    inventoryLaneBody($this->controller->unlink(inventoryLaneRequest(['product' => $product->uuid])));
    expect($product->fresh()->storefront_product_uuid)->toBeNull();
});

test('a product needs an id or a link to be found at all', function () {
    $find = new ReflectionMethod(InventoryController::class, 'findProduct');

    expect(fn () => $find->invoke($this->controller))->toThrow(HttpException::class, 'A Pallet product UUID or Storefront product UUID is required.');
});

test('availability says what can be sold, less the buffer and only from the warehouses the link names', function () {
    $product = ($this->product)([], 5);
    ($this->stock)($product, 50, null, $this->other);
    $product->update(['meta' => ['storefront' => ['rules' => ['buffer' => 2, 'warehouses' => [$this->warehouse->uuid]]]]]);
    $variant = ($this->variant)($product);

    [$status, $body] = inventoryLaneBody($this->controller->availability(inventoryLaneRequest(['storefront_product_uuid' => 'nobody', 'storefront_variant_uuid' => 'nv', 'quantity' => 3], 'GET')));
    expect($status)->toBe(404)->and($body)->toMatchArray(['available' => false, 'requested_quantity' => 3, 'shortage_quantity' => 3, 'storefront_product_uuid' => 'nobody', 'storefront_variant_uuid' => 'nv', 'message' => 'No linked Pallet product was found.']);

    [$status, $body] = inventoryLaneBody($this->controller->availability(inventoryLaneRequest(['storefront_product_uuid' => $product->storefront_product_uuid, 'quantity' => 3], 'GET')));
    expect($status)->toBe(200)->and($body)->toMatchArray(['available' => true, 'available_quantity' => 3, 'total_quantity' => 5, 'shortage_quantity' => 0, 'message' => 'Inventory is available.']);

    $body = inventoryLaneBody($this->controller->availability(inventoryLaneRequest(['storefront_product_uuid' => $product->storefront_product_uuid, 'quantity' => 4], 'GET')))[1];
    expect($body)->toMatchArray(['available' => false, 'shortage_quantity' => 1, 'message' => 'Insufficient inventory available for this Storefront product.']);

    $body = inventoryLaneBody($this->controller->availability(inventoryLaneRequest(['storefront_product_uuid' => $product->storefront_product_uuid, 'storefront_variant_uuid' => 'not-linked'], 'GET')))[1];
    expect($body)->toMatchArray(['available' => false, 'product_uuid' => $product->uuid, 'variant_uuid' => null, 'storefront_variant_uuid' => 'not-linked', 'message' => 'No linked Pallet variant was found.']);
});

test('availability of a whole cart answers line by line', function () {
    $product = ($this->product)([], 2);

    expect(inventoryLaneBody($this->controller->availabilityBatch(inventoryLaneRequest(['items' => []]))))->toBe([422, ['errors' => ['At least one Storefront inventory availability item is required.']]]);

    $request = inventoryLaneRequest(['quantity' => 1]);
    $request->merge(['items' => [(object) ['storefront_product_uuid' => $product->storefront_product_uuid], 'a line', ['storefront_product_uuid' => 'nobody', 'quantity' => 2], ['product' => $product->uuid, 'quantity' => 3]]]);
    [$status, $body] = inventoryLaneBody($this->controller->availabilityBatch($request));

    expect($status)->toBe(200)->and($body['available'])->toBeFalse()
        ->and($body['items'][0])->toMatchArray(['line_index' => 0, 'available' => true, 'available_quantity' => 2])
        ->and($body['items'][1])->toBe(['available' => false, 'line_index' => 1, 'error' => 'Availability batch item 1 must be an object.'])
        ->and($body['items'][2])->toMatchArray(['line_index' => 2, 'available' => false, 'requested_quantity' => 2, 'storefront_product_uuid' => 'nobody', 'error' => 'No linked Pallet product was found.'])
        ->and($body['items'][3])->toMatchArray(['line_index' => 3, 'available' => false, 'shortage_quantity' => 1]);
});

test('reserving holds stock once per cart line, and a changed quantity holds again', function () {
    $product = ($this->product)([], 5);
    $line    = ['storefront_product_uuid' => $product->storefront_product_uuid, 'storefront_cart_uuid' => 'cart-1', 'line_id' => 'line-1', 'storefront_store_uuid' => 'store-1'];
    $held    = fn () => (int) InventoryReservation::where('product_uuid', $product->uuid)->where('status', 'active')->sum('quantity');

    [$status, $body] = inventoryLaneBody($this->controller->reserve(inventoryLaneRequest($line + ['quantity' => 2])));
    expect($status)->toBe(200)->and($held())->toBe(2);
    $first = InventoryReservation::where('product_uuid', $product->uuid)->sole();
    expect($first->meta['storefront_line_uuid'])->toBe('line-1')->and($first->meta['storefront_reservation_key'])->toBeString()->and($first->expires_at)->not->toBeNull();

    // told again: the same hold
    inventoryLaneBody($this->controller->reserve(inventoryLaneRequest($line + ['quantity' => 2])));
    expect(InventoryReservation::where('product_uuid', $product->uuid)->count())->toBe(1);

    // another quantity: the old hold goes, a new one is made
    inventoryLaneBody($this->controller->reserve(inventoryLaneRequest($line + ['quantity' => 3])));
    expect($first->fresh()->status)->not->toBe('active')->and($held())->toBe(3);

    // a hold of the line that ran out is let go before holding again
    InventoryReservation::where('product_uuid', $product->uuid)->where('status', 'active')->update(['expires_at' => now()->subMinute()]);
    inventoryLaneBody($this->controller->reserve(inventoryLaneRequest($line + ['quantity' => 1, 'expires_at' => now()->addHour()->toDateTimeString()])));
    expect($held())->toBe(1)->and(InventoryReservation::where('product_uuid', $product->uuid)->where('status', 'active')->count())->toBe(1);

    // with a key of its own, and with nothing to tell holds apart
    inventoryLaneBody($this->controller->reserve(inventoryLaneRequest(['product' => $product->uuid, 'reservation_key' => 'k-1'])));
    inventoryLaneBody($this->controller->reserve(inventoryLaneRequest(['product' => $product->uuid])));
    expect(InventoryReservation::where('meta->storefront_reservation_key', 'k-1')->count())->toBe(1)->and($held())->toBe(3);
});

test('a reservation that cannot be made says why, with what there is', function () {
    $product = ($this->product)([], 2);
    $variant = ($this->variant)($product, ['storefront_variant_uuid' => 'sv-1']);
    $reserve = fn (array $input) => inventoryLaneBody($this->controller->reserve(inventoryLaneRequest($input)));

    [$status, $body] = $reserve(['storefront_product_uuid' => 'nobody', 'quantity' => 2]);
    expect($status)->toBe(404)->and($body)->toMatchArray(['error' => 'No linked Pallet product was found.', 'available_quantity' => 0, 'shortage_quantity' => 2, 'out_of_stock' => true, 'product_uuid' => null, 'storefront_product_uuid' => 'nobody', 'inventory_summary' => null]);

    [$status, $body] = $reserve(['storefront_product_uuid' => $product->storefront_product_uuid, 'storefront_variant_uuid' => 'nv']);
    expect($status)->toBe(404)->and($body)->toMatchArray(['error' => 'No linked Pallet variant was found.', 'product_uuid' => $product->uuid, 'storefront_variant_uuid' => 'nv', 'inventory_summary' => null]);

    [$status, $body] = $reserve(['storefront_product_uuid' => $product->storefront_product_uuid, 'quantity' => 5]);
    expect($status)->toBe(422)->and($body)->toMatchArray(['error' => 'Insufficient inventory available for this Storefront product.', 'available_quantity' => 2, 'shortage_quantity' => 3, 'out_of_stock' => false, 'storefront_product_uuid' => $product->storefront_product_uuid]);

    [$status, $body] = $reserve(['storefront_product_uuid' => $product->storefront_product_uuid, 'storefront_variant_uuid' => 'sv-1']);
    expect($status)->toBe(422)->and($body)->toMatchArray(['variant_uuid' => $variant->uuid, 'storefront_variant_uuid' => 'sv-1', 'available_quantity' => 0]);

    // a product whose link says not to hold
    $product->update(['meta' => ['storefront' => ['rules' => ['reserve_on_order' => false]]]]);
    expect($reserve(['storefront_product_uuid' => $product->storefront_product_uuid]))->toBe([200, ['reserved' => false, 'message' => 'This product does not hold stock for Storefront orders.']]);
});

test('a cart is reserved whole or not at all', function () {
    $product = ($this->product)([], 3);
    $loose   = ($this->product)(['meta' => ['storefront' => ['rules' => ['reserve_on_order' => false]]]], 3);
    $batch   = function (array $items, array $input = []) {
        $request = inventoryLaneRequest($input);
        $request->merge(['items' => $items]);

        return inventoryLaneBody($this->controller->reserveBatch($request), $request);
    };

    expect(inventoryLaneBody($this->controller->reserveBatch(inventoryLaneRequest())))->toBe([422, ['errors' => ['At least one Storefront inventory reservation item is required.']]]);

    [$status, $body] = $batch([['product' => $product->uuid, 'quantity' => 1], 'a line']);
    expect($status)->toBe(422)->and($body['error'])->toBe('Reservation batch item 1 must be an object.')
        ->and(InventoryReservation::where('product_uuid', $product->uuid)->where('status', 'active')->count())->toBe(0);

    [$status, $body] = $batch([(object) ['product' => $product->uuid, 'line_id' => 'l1'], ['product' => $loose->uuid, 'line_id' => 'l2']], ['storefront_checkout_uuid' => 'chk-1', 'quantity' => 2]);
    expect($status)->toBe(200)->and($body['data'])->toHaveCount(1)->and(InventoryReservation::where('product_uuid', $product->uuid)->value('meta')['storefront_checkout_uuid'])->toBe('chk-1');
});

test('reservations are let go or committed one by one, in a list, or by what they were held for', function () {
    $product = ($this->product)([], 10);
    $reserve = function (array $input) use ($product) {
        inventoryLaneBody($this->controller->reserve(inventoryLaneRequest(['product' => $product->uuid] + $input)));

        return InventoryReservation::where('product_uuid', $product->uuid)->latest('id')->first();
    };
    $one   = $reserve(['storefront_checkout_uuid' => 'chk-1', 'line_id' => 'a']);
    $two   = $reserve(['storefront_checkout_uuid' => 'chk-1', 'line_id' => 'b']);
    $three = $reserve(['storefront_order_uuid' => 'ord-1', 'line_id' => 'c']);
    $four  = $reserve(['storefront_cart_uuid' => 'cart-1', 'line_id' => 'd']);
    $five  = $reserve(['storefront_cart_uuid' => 'cart-2', 'line_id' => 'e']);

    // by what they were held for
    expect(inventoryLaneBody($this->controller->contextReservations(inventoryLaneRequest([], 'GET'))))->toBe([422, ['errors' => ['A Storefront checkout, cart, order, line, or reservation key is required.']]]);
    [$status, $body] = inventoryLaneBody($this->controller->contextReservations(inventoryLaneRequest(['checkout' => 'chk-1'], 'GET')));
    expect($status)->toBe(200)->and(array_column($body['data'], 'id'))->toHaveCount(2);
    expect(inventoryLaneBody($this->controller->contextReservations(inventoryLaneRequest(['order' => 'ord-1', 'cart_uuid' => null, 'line_uuid' => 'c', 'product' => $product->uuid], 'GET')))[1]['data'])->toHaveCount(1);
    expect(inventoryLaneBody($this->controller->contextReservations(inventoryLaneRequest(['cart' => 'cart-1'], 'GET')))[1]['data'])->toHaveCount(1);

    expect(inventoryLaneBody($this->controller->releaseContext(inventoryLaneRequest(['checkout' => 'none']))))->toBe([404, ['errors' => ['No releasable Storefront inventory reservations were found for this context.']]])
        ->and(inventoryLaneBody($this->controller->commitContext(inventoryLaneRequest(['checkout' => 'none']))))->toBe([404, ['errors' => ['No committable Storefront inventory reservations were found for this context.']]]);

    // a run out hold is still let go by its checkout, never committed
    $one->update(['expires_at' => now()->subMinute()]);
    [$status, $body] = inventoryLaneBody($this->controller->releaseContext(inventoryLaneRequest(['storefront_checkout_uuid' => 'chk-1'])));
    expect($status)->toBe(200)->and($body['data'])->toHaveCount(2)->and($one->fresh()->status)->toBe('released')->and($two->fresh()->status)->toBe('released');

    [$status] = inventoryLaneBody($this->controller->commitContext(inventoryLaneRequest(['order_uuid' => 'ord-1'])));
    expect($status)->toBe(200)->and($three->fresh()->status)->toBe('fulfilled');

    // a hold whose stock row is gone cannot be committed
    $four->update(['inventory_uuid' => (string) Str::uuid()]);
    expect(inventoryLaneBody($this->controller->commitContext(inventoryLaneRequest(['cart' => 'cart-1']))))->toBe([422, ['errors' => ['Reservation cannot be transitioned from its current state.']]])
        ->and(inventoryLaneBody($this->controller->commit($four->uuid)))->toBe([422, ['errors' => ['Reservation cannot be committed from its current state or inventory is insufficient.']]])
        ->and(inventoryLaneBody($this->controller->commitBatch(inventoryLaneRequest(['reservation_uuids' => [$four->uuid]]))))->toBe([422, ['errors' => ['Reservation cannot be transitioned from its current state.']]]);

    // in a list
    expect(inventoryLaneBody($this->controller->releaseBatch(inventoryLaneRequest())))->toBe([422, ['errors' => ['At least one reservation UUID is required.']]]);
    [$status, $body] = inventoryLaneBody($this->controller->releaseBatch(inventoryLaneRequest(['reservations' => "{$four->uuid}, "])));
    expect($status)->toBe(200)->and($body['data'])->toHaveCount(1)->and($four->fresh()->status)->toBe('released');
    expect(inventoryLaneBody($this->controller->releaseBatch(inventoryLaneRequest(['reservation_uuids' => [$four->uuid]]))))->toBe([422, ['errors' => ['Reservation cannot be transitioned from its current state.']]]);

    // one at a time
    $six      = $reserve(['storefront_cart_uuid' => 'cart-3', 'line_id' => 'f']);
    [$status] = inventoryLaneBody($this->controller->commitBatch(inventoryLaneRequest(['reservation_uuids' => [$five->public_id]])));
    expect($status)->toBe(200)->and($five->fresh()->status)->toBe('fulfilled');
    expect(inventoryLaneBody($this->controller->release($six->uuid))[0])->toBe(200)->and($six->fresh()->status)->toBe('released')
        ->and(inventoryLaneBody($this->controller->release($six->uuid)))->toBe([422, ['errors' => ['Reservation cannot be released from its current state.']]]);
    $seven = $reserve(['storefront_cart_uuid' => 'cart-4', 'line_id' => 'g']);
    expect(inventoryLaneBody($this->controller->commit($seven->public_id))[0])->toBe(200)->and($seven->fresh()->status)->toBe('fulfilled');
});
