<?php

use Fleetbase\Pallet\Models\BinLocation;
use Fleetbase\Pallet\Models\Inventory;
use Fleetbase\Pallet\Models\InventoryReservation;
use Fleetbase\Pallet\Models\Product;
use Fleetbase\Pallet\Models\ProductVariant;
use Fleetbase\Pallet\Models\Warehouse;
use Fleetbase\Pallet\Support\Extensions;
use Fleetbase\Storefront\Http\Controllers\Pallet\ProductLinkController;
use Fleetbase\Storefront\Support\Pallet\Extension;
use Fleetbase\Storefront\Support\Pallet\ProductLink;
use Illuminate\Database\QueryException;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/*
 * A Pallet product linked to one of a store's: finding it, making it, the rules it keeps in step, its variants, and the
 * controller Pallet's Storefront tab asks. Stock lives in Pallet; the store's tables are written as Storefront has them.
 */

/** The store's tables the link reads and writes, as columns of text: SQLite takes what Storefront writes into them. */
function productLinkLaneTables(): void
{
    $tables = [
        'stores'                    => ['public_id', 'company_uuid', 'name', 'currency'],
        'products'                  => ['public_id', 'company_uuid', 'created_by_uuid', 'store_uuid', 'category_uuid', 'primary_image_uuid', 'name', 'description', 'sku', 'price', 'sale_price', 'is_on_sale', 'is_available', 'track_inventory', 'currency', 'status', 'tags', 'translations', 'meta', 'slug', 'qr_code', 'barcode', 'youtube_urls', 'is_service', 'is_bookable', 'is_recommended', 'can_pickup'],
        'product_variants'          => ['public_id', 'product_uuid', 'name', 'description', 'translations', 'meta', 'is_required', 'is_multiselect', 'min', 'max', 'slug', 'created_by_uuid', 'company_uuid', 'category_uuid'],
        'product_variant_options'   => ['public_id', 'product_variant_uuid', 'name', 'description', 'translations', 'additional_cost', 'meta'],
        'catalogs'                  => ['public_id', 'company_uuid', 'store_uuid', 'name', 'status'],
        'catalog_category_products' => ['catalog_category_uuid', 'product_uuid', 'is_available'],
    ];
    foreach ($tables as $name => $columns) {
        if (Schema::hasTable($name)) {
            $missing = array_diff(array_merge(['uuid'], $columns), Schema::getColumnListing($name));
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
}

/** What a controller answered, as an array, and its status. */
function productLinkLaneAnswer($response): array
{
    return [$response->getStatusCode(), json_decode(json_encode($response->getData()), true)];
}

beforeEach(function () {
    config(['storefront.connection.db' => 'mysql', 'queue.default' => 'sync', 'cache.default' => 'array']);
    // a Storefront product draws its QR code on creation
    app()->register(Milon\Barcode\BarcodeServiceProvider::class);
    productLinkLaneTables();
    Extensions::forget();
    Extension::register();
    $this->reported = [];
    app(Illuminate\Contracts\Debug\ExceptionHandler::class)->reportable(function (Throwable $e) {
        $this->reported[] = $e;

        return false;
    });

    $this->company = (string) Str::uuid();
    $this->user    = (string) Str::uuid();
    DB::table('users')->insert(['uuid' => $this->user, 'company_uuid' => $this->company, 'name' => 'Linker']);
    session(['company' => $this->company, 'user' => $this->user]);
    $this->controller = new ProductLinkController();
    $this->warehouse  = Warehouse::create(['company_uuid' => $this->company, 'name' => 'Main DC', 'code' => 'M' . Str::random(6), 'status' => 'active']);
    $this->other      = Warehouse::create(['company_uuid' => $this->company, 'name' => 'Annex', 'code' => 'A' . Str::random(6), 'status' => 'active']);

    $this->row = function (string $table, array $values) {
        $values = array_map(fn ($value) => is_array($value) ? json_encode($value) : $value, $values) + ['uuid' => (string) Str::uuid(), 'company_uuid' => $this->company, 'public_id' => Str::singular($table) . '_' . Str::random(8), 'created_at' => now(), 'updated_at' => now()];
        DB::table($table)->insert(array_intersect_key($values, array_flip(Schema::getColumnListing($table))));

        return (object) $values;
    };
    $this->store = ($this->row)('stores', ['name' => 'Bolt shop', 'currency' => 'SGD']);
    $this->sold  = fn (array $values = []) => ($this->row)('products', $values + ['store_uuid' => $this->store->uuid, 'name' => 'Steel bracket', 'sku' => 'BR-' . Str::random(5), 'price' => 1200, 'sale_price' => 0, 'is_on_sale' => 0, 'is_available' => 1, 'currency' => 'SGD', 'status' => 'published']);
    $this->mine  = fn (array $values = []) => Product::create($values + ['company_uuid' => $this->company, 'name' => 'Steel bracket', 'sku' => 'BR-' . Str::random(5), 'unit_price' => 1500, 'sale_price' => 0, 'currency' => 'SGD']);
    $this->stock = function (Product $product, Warehouse $where, int $units) {
        $bin = BinLocation::create(['company_uuid' => $this->company, 'warehouse_uuid' => $where->uuid, 'bin_number' => 'P-' . Str::random(5), 'status' => 'active']);

        return Inventory::create(['company_uuid' => $this->company, 'product_uuid' => $product->uuid, 'warehouse_uuid' => $where->uuid, 'bin_location_uuid' => $bin->uuid, 'quantity' => $units, 'reserved_quantity' => 0, 'available_quantity' => $units, 'status' => 'active']);
    };
    $this->option = function (object $sold, string $group, string $name, array $meta = []) {
        $variant = DB::table('product_variants')->where('product_uuid', $sold->uuid)->where('name', $group)->first() ?? ($this->row)('product_variants', ['product_uuid' => $sold->uuid, 'name' => $group]);

        return ($this->row)('product_variant_options', ['product_variant_uuid' => $variant->uuid, 'name' => $name, 'additional_cost' => 0, 'meta' => $meta]);
    };
    $this->hold = fn (Product $product, int $units, array $meta = ['source' => 'storefront']) => InventoryReservation::create(['company_uuid' => $this->company, 'product_uuid' => $product->uuid, 'warehouse_uuid' => $this->warehouse->uuid, 'quantity' => $units, 'status' => 'active', 'type' => 'soft', 'reserved_at' => now(), 'meta' => $meta]);
    $this->call = fn (string $method, ...$arguments) => productLinkLaneAnswer($this->controller->{$method}(...$arguments));
});

afterEach(fn () => expect(array_map(fn ($e) => $e->getMessage(), $this->reported ?? []))->toBe([]));

test('without the store\'s tables the link says Storefront is not installed', function () {
    config(['storefront.connection.db' => 'nowhere']);
    $product = ($this->mine)();

    expect(ProductLink::installed())->toBeFalse()
        ->and(ProductLink::state($product))->toBe(['installed' => false, 'linked' => false])
        ->and(($this->call)('show', $product->uuid))->toBe([200, ['installed' => false, 'linked' => false]])
        ->and(($this->call)('sync', $product->uuid))->toBe([422, ['errors' => ['Storefront is not installed.']]]);
});

test('searching a store finds the same SKU first, then names, and says who holds a link', function () {
    $product = ($this->mine)(['name' => 'Steel bracket large', 'sku' => 'SB-100']);
    $bySku   = ($this->sold)(['name' => 'Bracket', 'sku' => 'SB-100']);
    $byName  = ($this->sold)(['name' => 'Large steel shelf', 'sku' => null, 'price' => null]);
    $held    = ($this->sold)(['name' => 'Steel hook', 'sku' => 'HK-1']);
    $holder  = ($this->mine)(['name' => 'Hook', 'storefront_product_uuid' => $held->uuid]);
    ProductLink::log($holder, 'linked', 'Linked to Steel hook, matched by name.');
    ($this->hold)($holder, 2);
    ($this->hold)($holder, 1, ['storefront_context_uuid' => 'ctx']);
    ($this->hold)($holder, 4, ['source' => 'pallet']);

    $found = ProductLink::search($product, $this->store->uuid, null);
    expect(array_column($found, 'uuid'))->toBe([$bySku->uuid, $byName->uuid, $held->uuid])
        ->and($found[0]['match'])->toBe('sku')->and($found[1]['match'])->toBe('name')->and($found[1]['price'])->toBeNull()
        ->and($found[0]['store'])->toBe('Bolt shop')->and($found[0]['image'])->toBeNull()
        ->and($found[2]['linked_to'])->toMatchArray(['uuid' => $holder->uuid, 'holds' => 2, 'held_units' => 3])
        ->and($found[2]['linked_to']['since'])->not->toBeNull();

    // a term looks in names, SKUs and the id; a product without SKU or long words finds nothing by itself
    expect(array_column(ProductLink::search($product, null, 'hook'), 'uuid'))->toBe([$held->uuid])
        ->and(array_column(ProductLink::search($product, null, $byName->public_id), 'uuid'))->toBe([$byName->uuid])
        ->and(ProductLink::search(($this->mine)(['name' => 'X', 'sku' => null]), null, ''))->toBe([])
        ->and(ProductLink::hasSku($product, $this->store->uuid))->toBeTrue()
        ->and(ProductLink::hasSku($product, (string) Str::uuid()))->toBeFalse()
        ->and(ProductLink::hasSku(($this->mine)(['sku' => null]), null))->toBeFalse();

    [$status, $body] = ($this->call)('candidates', new Request(['store' => $this->store->uuid]), $product->public_id);
    expect($status)->toBe(200)->and($body['has_sku'])->toBeTrue()->and($body['products'])->toHaveCount(3)->and($body['stores'][0])->toMatchArray(['name' => 'Bolt shop', 'products' => 3]);
});

test('a new store product is made from a Pallet one, with its categories, rules and choices, or not at all', function () {
    $product = ($this->mine)(['unit_price' => 0, 'sale_price' => 900, 'description' => 'Zinc plated', 'photo_uuid' => (string) Str::uuid(), 'tags' => ['steel'], 'meta' => ['options' => [['name' => 'Finish']]]]);
    $variant = ProductVariant::create(['company_uuid' => $this->company, 'product_uuid' => $product->uuid, 'name' => 'Zinc', 'unit_price' => 1300]);

    expect(fn () => ProductLink::create($product, ['store' => 'nope']))->toThrow(RuntimeException::class, 'Choose a store.')
        ->and(fn () => ProductLink::create($product, ['store' => $this->store->public_id, 'price' => 0]))->toThrow(RuntimeException::class, 'Storefront needs a price');
    // a choice that is not there undoes the new product as well
    $before = DB::table('products')->count();
    expect(fn () => ProductLink::create($product, ['store' => $this->store->uuid, 'price' => 1000, 'map' => [$variant->uuid => (string) Str::uuid()]]))->toThrow(RuntimeException::class, 'not on this Storefront product')
        ->and(DB::table('products')->count())->toBe($before)->and($product->fresh()->storefront_product_uuid)->toBeNull();

    [$status, $state] = ($this->call)('createProduct', new Request(['store' => $this->store->uuid, 'price' => 1000, 'publish' => true, 'description' => '  ', 'catalog_categories' => ['cat-1'], 'rules' => ['push_price' => 'yes', 'buffer' => -3, 'warehouses' => [$this->warehouse->uuid]], 'map' => [$variant->uuid => 'create']]), $product->uuid);
    $made             = DB::table('products')->where('uuid', $product->fresh()->storefront_product_uuid)->first();
    expect($status)->toBe(200)->and($state['linked'])->toBeTrue()
        ->and($made)->toMatchObject(['name' => 'Steel bracket', 'price' => '1000', 'sale_price' => '900', 'is_on_sale' => '1', 'status' => 'published', 'description' => null, 'primary_image_uuid' => $product->photo_uuid])
        ->and(DB::table('catalog_category_products')->where('product_uuid', $made->uuid)->value('catalog_category_uuid'))->toBe('cat-1')
        ->and((float) $product->fresh()->unit_price)->toBe(1000.0)
        ->and($state['rules'])->toMatchArray(['push_price' => true, 'buffer' => 0, 'warehouses' => [$this->warehouse->uuid]])
        ->and($state['options'])->toHaveCount(1)->and($state['options'][0])->toMatchArray(['name' => 'Zinc', 'variant' => 'Finish', 'label' => 'Finish · Zinc', 'additional_cost' => 300.0])
        ->and($variant->fresh()->storefront_variant_uuid)->toBe($state['options'][0]['uuid'])
        ->and(array_column($state['log'], 'event'))->toBe(['mapped', 'created'])
        ->and($state['log'][1]['by'])->toBe('Linker');

    expect(($this->call)('createProduct', new Request(['store' => $this->store->uuid]), $product->uuid))->toBe([422, ['errors' => ['This product is already linked to Storefront.']]]);

    // no images, no description of its own: the Pallet one's
    $plain = ($this->mine)(['description' => 'Plain', 'photo_uuid' => (string) Str::uuid()]);
    ProductLink::create($plain, ['store' => $this->store->uuid, 'images' => false]);
    expect(DB::table('products')->where('uuid', $plain->fresh()->storefront_product_uuid)->first())->toMatchObject(['primary_image_uuid' => null, 'description' => 'Plain', 'price' => '1500', 'status' => 'draft']);
});

test('the rules decide what a sync pushes, and the log says what changed', function () {
    $sold    = ($this->sold)(['price' => 1200, 'is_available' => 1]);
    $product = ($this->mine)(['name' => 'Better bracket', 'description' => 'Hot dipped', 'photo_uuid' => 'photo-1', 'unit_price' => 1500, 'sale_price' => 1400, 'storefront_product_uuid' => $sold->uuid]);
    ($this->stock)($product, $this->warehouse, 3);
    ($this->stock)($product, $this->other, 4);

    // nothing pushes until a rule says so
    $state = ProductLink::sync($product);
    expect($state['log'][0])->toMatchArray(['event' => 'synced', 'message' => 'Everything was already in step (7 available).'])->and($state['in_sync'])->toBeTrue();

    ProductLink::rules($product, ['push_price' => true, 'push_name' => '1', 'push_images' => 'on', 'hide_when_out' => true, 'buffer' => 2, 'warehouses' => [$this->other->uuid], 'nonsense' => 1]);
    expect($product->fresh()->meta['storefront']['rules'])->not->toHaveKey('nonsense');
    $state = ProductLink::sync($product->fresh());
    expect($state['log'][0]['message'])->toBe('Updated price, sale price, name, description, image (2 available).')
        ->and(DB::table('products')->where('uuid', $sold->uuid)->first())->toMatchObject(['price' => '1500', 'sale_price' => '1400', 'is_on_sale' => '1', 'name' => 'Better bracket', 'description' => 'Hot dipped', 'primary_image_uuid' => 'photo-1'])
        ->and(collect($state['warehouses'])->pluck('is_counted', 'name')->all())->toBe(['Annex' => true, 'Main DC' => false])
        ->and($state['available'])->toBe(2);

    // only availability changed: the words have nothing but "availability"; a change of is_on_sale alone reads "price"
    ProductLink::rules($product->fresh(), ['buffer' => 10]);
    expect(ProductLink::sync($product->fresh())['log'][0]['message'])->toBe('Updated availability (0 available).');
    DB::table('products')->where('uuid', $sold->uuid)->update(['is_on_sale' => 0]);
    expect(ProductLink::sync($product->fresh())['log'][0]['message'])->toBe('Updated price (0 available).');

    // the link keeps the last fifty things it did
    foreach (range(1, 55) as $at) {
        ProductLink::log($product, 'pushed', "Push {$at}");
    }
    expect($product->fresh()->meta['storefront']['log'])->toHaveCount(50);

    // the store's product is gone
    DB::table('products')->where('uuid', $sold->uuid)->update(['deleted_at' => now()]);
    expect(fn () => ProductLink::sync($product->fresh()))->toThrow(RuntimeException::class, 'no longer exists')
        ->and(ProductLink::state($product->fresh()))->toMatchArray(['linked' => true, 'missing' => true])->not->toHaveKey('product');
});

test('stock and price changes push on their own once committed, and a failure is only reported', function () {
    $sold    = ($this->sold)(['is_available' => 1]);
    $product = ($this->mine)(['storefront_product_uuid' => $sold->uuid, 'meta' => ['storefront' => ['rules' => ['hide_when_out' => true, 'push_price' => true]]]]);
    $row     = ($this->stock)($product, $this->warehouse, 0);
    expect(DB::table('products')->where('uuid', $sold->uuid)->value('is_available'))->toBe('0');

    $row->update(['available_quantity' => 5, 'quantity' => 5]);
    expect(DB::table('products')->where('uuid', $sold->uuid)->value('is_available'))->toBe('1');
    $product->update(['unit_price' => 1800]);
    expect(DB::table('products')->where('uuid', $sold->uuid)->value('price'))->toBe('1800')
        ->and(collect($product->fresh()->meta['storefront']['log'])->pluck('event')->unique()->values()->all())->toBe(['pushed']);

    // nothing to push, nothing written; an unlinked product or none at all is left alone
    $count = count($product->fresh()->meta['storefront']['log']);
    ProductLink::touch($product->uuid);
    ProductLink::touch(null);
    ProductLink::touch(($this->mine)()->uuid);
    expect($product->fresh()->meta['storefront']['log'])->toHaveCount($count);

    // what breaks is reported and the stock movement still happens
    $product->forceFill(['meta' => ['storefront' => ['rules' => ['hide_when_out' => true, 'warehouses' => 'not-a-list']]]])->saveQuietly();
    $row->update(['available_quantity' => 4, 'quantity' => 4]);
    expect($this->reported)->toHaveCount(1)->and($row->fresh()->available_quantity)->toBe(4);
    $this->reported = [];
});

test('the company\'s settings are the rules of a product that has none of its own', function () {
    Fleetbase\Pallet\Support\PalletSettings::save(['storefront' => ['push_name' => true]]);
    $product = ($this->mine)(['company_uuid' => session('company')]);

    expect(ProductLink::current($product)['push_name'])->toBe(Fleetbase\Pallet\Support\PalletSettings::get('storefront.push_name', false, $this->company));
});

test('variants map to the store\'s choices: guessed by SKU or name, created, moved, never twice', function () {
    $sold    = ($this->sold)();
    $product = ($this->mine)(['storefront_product_uuid' => $sold->uuid, 'unit_price' => 1000]);
    $zinc    = ProductVariant::create(['company_uuid' => $this->company, 'product_uuid' => $product->uuid, 'name' => 'Zinc / Large', 'sku' => 'Z-L', 'option_values' => ['finish' => 'Zinc', 'size' => 'Large']]);
    $black   = ProductVariant::create(['company_uuid' => $this->company, 'product_uuid' => $product->uuid, 'name' => 'Black', 'option_values' => ['finish' => 'Black'], 'unit_price' => null]);
    $raw     = ProductVariant::create(['company_uuid' => $this->company, 'product_uuid' => $product->uuid, 'name' => 'Raw', 'unit_price' => 800]);
    $bySku   = ($this->option)($sold, 'Finish', 'Zinc large', ['sku' => 'z-l']);
    $byName  = ($this->option)($sold, 'Finish', 'black');
    $spare   = ($this->option)($sold, 'Finish', 'Copper');

    $guess = ProductLink::guesses($product, $sold->uuid);
    expect($guess['variants']->pluck('match', 'name')->all())->toBe(['Zinc / Large' => 'sku', 'Black' => 'name', 'Raw' => null])
        ->and($guess['variants']->pluck('suggested', 'name')->all())->toBe(['Zinc / Large' => $bySku->uuid, 'Black' => $byName->uuid, 'Raw' => null])
        ->and($guess['unmatched']->pluck('uuid')->all())->toBe([$spare->uuid]);

    expect(fn () => ProductLink::map($product, [$zinc->uuid => $bySku->uuid, $black->uuid => $bySku->uuid]))->toThrow(RuntimeException::class, 'same Storefront choice');
    $elsewhere = ($this->mine)();
    ProductVariant::create(['company_uuid' => $this->company, 'product_uuid' => $elsewhere->uuid, 'name' => 'Copper', 'storefront_variant_uuid' => $spare->uuid]);
    expect(fn () => ProductLink::map($product, [$zinc->uuid => $spare->uuid]))->toThrow(RuntimeException::class, 'linked to another product');

    [$status, $state] = ($this->call)('mapVariants', new Request(['map' => [$zinc->uuid => $bySku->uuid, $black->uuid => 'create', $raw->uuid => null]]), $product->uuid);
    expect($status)->toBe(200)->and($zinc->fresh()->storefront_variant_uuid)->toBe($bySku->uuid)->and($raw->fresh()->storefront_variant_uuid)->toBeNull()
        ->and($state['unmapped'])->toBe(1)->and($state['log'][0]['message'])->toBe('2 of 3 variants mapped.');
    $made = DB::table('product_variant_options')->where('uuid', $black->fresh()->storefront_variant_uuid)->first();
    // the new choice goes under the product's first group, and costs nothing more without a price of its own
    expect($made)->toMatchObject(['name' => 'Black', 'additional_cost' => '0', 'product_variant_uuid' => $bySku->product_variant_uuid]);

    // mapped ones show as mapped, on the linked product; on one being considered nothing is mapped
    $guess = ProductLink::guesses($product->fresh(), $sold->uuid);
    expect($guess['variants']->pluck('match', 'name')->all())->toBe(['Zinc / Large' => 'mapped', 'Black' => 'mapped', 'Raw' => null]);
    [$status, $other] = ($this->call)('variants', new Request(['storefront_product' => ($this->sold)()->uuid]), $product->uuid);
    expect($status)->toBe(200)->and(array_column($other['variants'], 'mapped'))->toBe([null, null, null]);
    expect(($this->call)('variants', new Request(), $product->uuid)[1]['options'])->toHaveCount(4)
        ->and(($this->call)('variants', new Request(['storefront_product' => 'gone']), $product->uuid))->toBe([422, ['errors' => ['That Storefront product no longer exists.']]])
        ->and(($this->call)('mapVariants', new Request(), $elsewhere->uuid))->toBe([422, ['errors' => ['Link the product first.']]]);
});

test('a choice made for a product without groups starts one named by its options', function () {
    $named   = ($this->sold)();
    $product = ($this->mine)(['storefront_product_uuid' => $named->uuid, 'unit_price' => 1000, 'meta' => ['options' => [['name' => 'Finish'], ['name' => 'Size']]]]);
    $variant = ProductVariant::create(['company_uuid' => $this->company, 'product_uuid' => $product->uuid, 'name' => 'Zinc', 'unit_price' => 1250]);
    ProductLink::map($product, [$variant->uuid => 'create']);
    $option = DB::table('product_variant_options')->where('uuid', $variant->fresh()->storefront_variant_uuid)->first();
    expect(DB::table('product_variants')->where('uuid', $option->product_variant_uuid)->value('name'))->toBe('Finish and Size')->and($option->additional_cost)->toBe('250');

    $bare    = ($this->sold)();
    $product = ($this->mine)(['storefront_product_uuid' => $bare->uuid]);
    $variant = ProductVariant::create(['company_uuid' => $this->company, 'product_uuid' => $product->uuid, 'name' => 'Plain']);
    ProductLink::map($product, [$variant->uuid => 'create']);
    expect(DB::table('product_variants')->where('product_uuid', $bare->uuid)->value('name'))->toBe('Variant');
});

test('linking takes a store product, asks before taking it from another, and moves it with its holds', function () {
    $sold    = ($this->sold)(['sku' => null, 'name' => 'Shelf bracket']);
    $product = ($this->mine)(['sku' => 'SB-9']);
    $variant = ProductVariant::create(['company_uuid' => $this->company, 'product_uuid' => $product->uuid, 'name' => 'Zinc', 'storefront_variant_uuid' => 'old-choice']);

    expect(($this->call)('link', new Request(['storefront_product' => 'gone']), $product->uuid))->toBe([422, ['errors' => ['That Storefront product no longer exists.']]]);
    [$status, $state] = ($this->call)('link', new Request(['storefront_product' => $sold->public_id, 'rules' => ['push_name' => true]]), $product->uuid);
    expect($status)->toBe(200)->and($state['product']['uuid'])->toBe($sold->uuid)->and($state['rules']['push_name'])->toBeTrue()
        ->and(DB::table('products')->where('uuid', $sold->uuid)->value('sku'))->toBe('SB-9')
        ->and($state['log'][1]['message'])->toBe('Linked to Shelf bracket, matched by name; SKU set on Storefront.')
        ->and($variant->fresh()->storefront_variant_uuid)->toBeNull();

    // the name was pushed by the rule; another product asks for it: told who has it, then moves it with move
    // the SKU matches whatever its case
    $other           = ($this->mine)(['sku' => 'sb-9']);
    $hold            = ($this->hold)($product, 2);
    [$status, $body] = ($this->call)('link', new Request(['storefront_product' => $sold->uuid]), $other->uuid);
    expect($status)->toBe(409)->and($body['conflict'])->toMatchArray(['uuid' => $product->uuid, 'holds' => 1, 'held_units' => 2]);

    $choice           = ($this->option)($sold, 'Finish', 'Zinc');
    $mine             = ProductVariant::create(['company_uuid' => $this->company, 'product_uuid' => $other->uuid, 'name' => 'Zinc']);
    [$status, $state] = ($this->call)('link', new Request(['storefront_product' => $sold->uuid, 'move' => true, 'map' => [$mine->uuid => $choice->uuid]]), $other->uuid);
    expect($status)->toBe(200)->and($state['log'][2]['message'])->toBe('Linked to Steel bracket, matched by SKU.')
        ->and($hold->fresh()->status)->not->toBe('active')
        ->and($product->fresh()->storefront_product_uuid)->toBeNull()
        ->and(collect($product->fresh()->meta['storefront']['log'])->last()['message'])->toBe("The link to Steel bracket moved to {$other->name}.")
        ->and($mine->fresh()->storefront_variant_uuid)->toBe($choice->uuid);

    // linking it again to the same keeps the variants; a plain name match says so
    [$status, $state] = ($this->call)('link', new Request(['storefront_product' => $sold->uuid]), $other->uuid);
    expect($mine->fresh()->storefront_variant_uuid)->toBe($choice->uuid);
    $named = ($this->sold)(['sku' => 'OTHER']);
    expect(($this->call)('link', new Request(['storefront_product' => $named->uuid]), ($this->mine)()->uuid)[1]['log'][1]['message'])->toBe('Linked to Steel bracket, matched by name.');

    [$status, $state] = ($this->call)('unlink', $other->uuid);
    expect($status)->toBe(200)->and($state['linked'])->toBeFalse()->and($mine->fresh()->storefront_variant_uuid)->toBeNull()->and($state['log'][0]['event'])->toBe('unlinked');
});

test('the Storefront tab shows the store product, its catalogs, holds and rules', function () {
    $sold    = ($this->sold)();
    $product = ($this->mine)(['storefront_product_uuid' => $sold->uuid]);
    $catalog = ($this->row)('catalogs', ['store_uuid' => $this->store->uuid, 'name' => 'Main menu', 'status' => 'published']);
    $group   = (string) Str::uuid();
    DB::table('categories')->insert(['uuid' => $group, 'company_uuid' => $this->company, 'name' => 'Brackets', 'owner_uuid' => $catalog->uuid, 'for' => 'storefront_catalog']);
    DB::table('categories')->insert(['uuid' => $loose = (string) Str::uuid(), 'company_uuid' => $this->company, 'name' => 'Loose', 'owner_uuid' => 'no-catalog', 'for' => 'storefront_catalog']);
    foreach ([$group, $loose] as $category) {
        ($this->row)('catalog_category_products', ['catalog_category_uuid' => $category, 'product_uuid' => $sold->uuid, 'is_available' => 1]);
    }
    ($this->hold)($product, 3);

    [$status, $state] = ($this->call)('show', $product->public_id);
    expect($status)->toBe(200)->and($state['store']['name'])->toBe('Bolt shop')->and($state['in_sync'])->toBeTrue()
        ->and($state['catalogs'])->toBe([['name' => 'Main menu', 'category' => 'Brackets', 'status' => 'published', 'is_available' => true]])
        ->and($state['holds'][0]['quantity'])->toBe(3)->and($state['product']['price'])->toEqual(1200)
        ->and($state['linked_at'])->toBeNull()->and($state['synced_at'])->toBeNull();
    expect(($this->call)('show', 'nobody'))->toBe([422, ['errors' => ['No query results for model [Fleetbase\Pallet\Models\Product].']]]);

    [$status, $state] = ($this->call)('rules', new Request(['push_availability' => false]), $product->uuid);
    expect($status)->toBe(200)->and($state['rules']['push_availability'])->toBeFalse();
    expect(($this->call)('sync', $product->uuid)[1]['log'][0]['event'])->toBe('synced');

    // a store's product categories and its catalogs to put a new product in
    DB::table('categories')->insert(['uuid' => (string) Str::uuid(), 'company_uuid' => $this->company, 'name' => 'Hardware', 'owner_uuid' => $this->store->uuid, 'for' => 'storefront_product']);
    DB::table('categories')->insert(['uuid' => (string) Str::uuid(), 'company_uuid' => $this->company, 'name' => 'Gone store', 'owner_uuid' => 'no-store', 'for' => 'storefront_product']);
    [$status, $choices] = ($this->call)('choices', new Request(['store' => $this->store->uuid]), $product->uuid);
    expect($status)->toBe(200)->and(array_column($choices['categories'], 'name'))->toBe(['Hardware'])
        ->and($choices['catalogs'][0])->toMatchArray(['name' => 'Main menu', 'categories' => [['uuid' => $group, 'name' => 'Brackets']]]);
    [$status, $categories] = ($this->call)('categories');
    expect($categories['categories'])->toBe([['uuid' => DB::table('categories')->where('name', 'Hardware')->where('company_uuid', $this->company)->value('uuid'), 'name' => 'Hardware', 'store' => 'Bolt shop']]);
});

test('a database error is not turned into a message', function () {
    config(['database.connections.halfway' => ['driver' => 'sqlite', 'database' => ':memory:', 'prefix' => ''], 'storefront.connection.db' => 'halfway']);
    Schema::connection('halfway')->create('products', fn ($table) => $table->increments('id'));
    $product = ($this->mine)();

    expect(fn () => $this->controller->candidates(new Request(), $product->uuid))->toThrow(QueryException::class);
});
