<?php

namespace Fleetbase\Storefront\Support\Pallet;

use Fleetbase\Models\Category;
use Fleetbase\Models\File;
use Fleetbase\Pallet\Models\Inventory;
use Fleetbase\Pallet\Models\InventoryReservation;
use Fleetbase\Pallet\Models\Product;
use Fleetbase\Pallet\Models\ProductVariant;
use Fleetbase\Pallet\Models\Warehouse;
use Fleetbase\Pallet\Support\PalletSettings;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/**
 * A Pallet product linked to one of a store: finding the product to link, making one, what
 * the link keeps in step and what it did. Used only where Pallet is installed as well; see
 * `Extension`, which plugs it in.
 */
class ProductLink
{
    public const RULES = ['push_price' => false, 'push_images' => false, 'push_name' => false, 'hide_when_out' => false, 'push_availability' => true, 'reserve_on_order' => true, 'warehouses' => [], 'buffer' => 0];
    public const LOG   = 50;

    /** What a product sends when it changes, so the link follows without anyone pressing Sync. */
    public static function follow(): void
    {
        // orders wait for a product that was sold before it was linked
        // listeners answer nothing: a `false` from one stops the product's other `saved` listeners
        Product::saved(function ($product) {
            if ($product->wasChanged('storefront_product_uuid')) {
                DB::afterCommit(fn () => Conflicts::linked($product->storefront_product_uuid));
            }
        });
        ProductVariant::saved(function ($variant) {
            if ($variant->wasChanged('storefront_variant_uuid')) {
                DB::afterCommit(fn () => Conflicts::linked($variant->product?->storefront_product_uuid));
            }
        });
        Inventory::saved(function ($row) {
            if ($row->wasRecentlyCreated || $row->wasChanged(['available_quantity', 'status', 'warehouse_uuid'])) {
                static::touch($row->product_uuid);
            }
        });
        Product::saved(function ($product) {
            if ($product->storefront_product_uuid && $product->wasChanged(['unit_price', 'sale_price', 'name', 'description', 'photo_uuid'])) {
                static::touch($product->uuid);
            }
        });
    }

    /** Push what changed once it is committed. Storefront being unreachable never stops a stock movement. */
    public static function touch(?string $uuid): void
    {
        if (!$uuid || !Product::where('uuid', $uuid)->whereNotNull('storefront_product_uuid')->exists()) {
            return;
        }
        DB::afterCommit(function () use ($uuid) {
            try {
                $product = Product::where('uuid', $uuid)->first();
                $row     = $product && static::installed() ? static::linked($product) : null;
                if ($row && static::pending($product, $row)->isNotEmpty()) {
                    static::push($product, $row, true);
                }
            } catch (\Throwable $e) {
                report($e);
            }
        });
    }

    /** The rules a product's link runs by: its own over the company's. */
    public static function current(Product $product): array
    {
        $company = array_intersect_key((array) PalletSettings::get('storefront', [], $product->company_uuid), self::RULES);

        return array_merge(self::RULES, $company, (array) data_get($product->meta, 'storefront.rules', []));
    }

    public static function installed(): bool
    {
        try {
            return class_exists('Fleetbase\Storefront\Models\Product') && Schema::connection(static::name())->hasTable('products');
        } catch (\Throwable $e) {
            return false;
        }
    }

    public static function table(string $table)
    {
        return DB::connection(static::name())->table($table);
    }

    public static function stores(): Collection
    {
        return static::table('stores')->where('company_uuid', session('company'))->whereNull('deleted_at')->orderBy('name')->get(['uuid', 'public_id', 'name', 'currency'])->each(function ($store) {
            $store->products = static::table('products')->where('store_uuid', $store->uuid)->whereNull('deleted_at')->count();
        });
    }

    /**
     * Products of a store to choose from: same SKU first, then by name, each with how it
     * matched and which Pallet product holds it already.
     */
    public static function search(Product $product, ?string $store, ?string $query): array
    {
        $base  = fn () => static::table('products')->where('company_uuid', session('company'))->whereNull('deleted_at')->when($store, fn ($where) => $where->where('store_uuid', $store));
        $cols  = ['uuid', 'public_id', 'name', 'sku', 'price', 'sale_price', 'currency', 'store_uuid', 'status', 'is_available', 'primary_image_uuid'];
        $term  = trim((string) $query);
        $found = collect();
        if ($term !== '') {
            $like  = '%' . addcslashes($term, '%_\\') . '%';
            $found = $base()->where(fn ($where) => $where->where('name', 'like', $like)->orWhere('sku', 'like', $like)->orWhere('public_id', $term))->limit(25)->get($cols);
        } else {
            $found = $product->sku ? $base()->where('sku', $product->sku)->limit(5)->get($cols) : $found;
            $words = collect(preg_split('/\s+/', $product->name))->filter(fn ($word) => mb_strlen($word) > 2)->take(5);
            if ($words->isNotEmpty()) {
                $found = $found->concat($base()->where(fn ($where) => $words->each(fn ($word) => $where->orWhere('name', 'like', '%' . addcslashes($word, '%_\\') . '%')))->limit(20)->get($cols))->unique('uuid');
            }
        }
        $links  = Product::where('company_uuid', session('company'))->whereIn('storefront_product_uuid', $found->pluck('uuid'))->get()->keyBy('storefront_product_uuid');
        $stores = static::stores()->keyBy('uuid');
        $images = File::whereIn('uuid', $found->pluck('primary_image_uuid')->filter())->get()->keyBy('uuid');

        return $found->map(function ($row) use ($product, $links, $stores, $images) {
            $holder = $links->get($row->uuid);
            $sku    = $product->sku && strcasecmp((string) $row->sku, $product->sku) === 0;

            return ['uuid' => $row->uuid, 'id' => $row->public_id, 'name' => $row->name, 'sku' => $row->sku, 'price' => $row->price !== null ? (float) $row->price : null, 'currency' => $row->currency, 'status' => $row->status, 'image' => $images->get($row->primary_image_uuid)?->url, 'store' => $stores->get($row->store_uuid)?->name, 'store_uuid' => $row->store_uuid, 'match' => $sku ? 'sku' : 'name', 'linked_to' => $holder && $holder->uuid !== $product->uuid ? static::holder($holder) : null];
        })->sortBy(fn ($row) => [$row['linked_to'] ? 1 : 0, $row['match'] === 'sku' ? 0 : 1, $row['name']])->values()->all();
    }

    /** Whether the store sells something under this product's SKU. */
    public static function hasSku(Product $product, ?string $store): bool
    {
        return $product->sku && static::table('products')->where('company_uuid', session('company'))->whereNull('deleted_at')->when($store, fn ($where) => $where->where('store_uuid', $store))->where('sku', $product->sku)->exists();
    }

    /** Who holds a link, and the Storefront holds that moving it would release. */
    public static function holder(Product $product): array
    {
        $holds = static::holds($product);

        return ['id' => $product->public_id, 'uuid' => $product->uuid, 'name' => $product->name, 'sku' => $product->sku, 'since' => static::event($product, ['linked', 'created'])['at'] ?? null, 'holds' => $holds->count(), 'held_units' => (int) $holds->sum('quantity')];
    }

    /** The last thing of a kind the link did. */
    protected static function event(Product $product, array $events): ?array
    {
        return collect((array) data_get($product->meta, 'storefront.log', []))->last(fn ($row) => in_array($row['event'], $events, true));
    }

    /** Create the Storefront product from this one and link them, or neither. */
    public static function create(Product $product, array $input): array
    {
        $store = static::stores()->first(fn ($row) => in_array(data_get($input, 'store'), [$row->uuid, $row->public_id], true));
        if (!$store) {
            throw new \RuntimeException('Choose a store.');
        }
        if ($product->storefront_product_uuid) {
            throw new \RuntimeException('This product is already linked to Storefront.');
        }
        $price = data_get($input, 'price', $product->unit_price);
        if (!is_numeric($price) || (float) $price <= 0) {
            throw new \RuntimeException('Storefront needs a price. Enter one to continue.');
        }

        $connection = DB::connection(static::name());
        $connection->beginTransaction();
        try {
            $class = 'Fleetbase\Storefront\Models\Product';
            $made  = $class::create([
                'company_uuid'       => session('company'),
                'created_by_uuid'    => session('user'),
                'store_uuid'         => $store->uuid,
                'category_uuid'      => data_get($input, 'category_uuid'),
                'primary_image_uuid' => data_get($input, 'images', true) ? $product->photo_uuid : null,
                'name'               => data_get($input, 'name') ?: $product->name,
                'description'        => array_key_exists('description', $input) ? (trim((string) $input['description']) ?: null) : $product->description,
                'sku'                => data_get($input, 'sku') ?: $product->sku,
                'price'              => (int) round((float) $price),
                'sale_price'         => (int) round((float) $product->sale_price),
                'is_on_sale'         => (float) $product->sale_price > 0,
                'currency'           => $product->currency ?: $store->currency,
                'is_available'       => true,
                'track_inventory'    => true,
                'status'             => data_get($input, 'publish') ? 'published' : 'draft',
                'tags'               => (array) $product->tags,
            ]);
            foreach ((array) data_get($input, 'catalog_categories', []) as $category) {
                static::table('catalog_category_products')->insert(['uuid' => (string) Str::uuid(), 'catalog_category_uuid' => $category, 'product_uuid' => $made->uuid, 'is_available' => true, 'created_at' => now(), 'updated_at' => now()]);
            }
            DB::transaction(function () use ($product, $made, $price, $input) {
                if ((float) $product->unit_price <= 0) {
                    $product->unit_price = (float) $price;
                }
                $product->storefront_product_uuid = $made->uuid;
                $product->save();
                static::rules($product, (array) data_get($input, 'rules', []));
                static::log($product, 'created', "Created {$made->name} in Storefront and linked it.");
                if ($map = (array) data_get($input, 'map', [])) {
                    static::map($product, $map);
                }
            });
            $connection->commit();
        } catch (\Throwable $e) {
            $connection->rollBack();
            throw $e;
        }

        return static::state($product->fresh());
    }

    /** Set which fields the link keeps in step. */
    public static function rules(Product $product, array $rules): array
    {
        $next = array_merge(static::current($product), array_intersect_key($rules, self::RULES));
        foreach (self::RULES as $key => $default) {
            $next[$key] = is_bool($default) ? filter_var($next[$key], FILTER_VALIDATE_BOOLEAN) : (is_int($default) ? max(0, (int) $next[$key]) : array_values((array) $next[$key]));
        }
        static::write($product, 'rules', $next);

        return $next;
    }

    /** Push what the rules say to Storefront now, and write down what changed. */
    public static function sync(Product $product): array
    {
        $row = static::linked($product);
        if (!$row) {
            throw new \RuntimeException('The Storefront product no longer exists. Unlink it and choose another.');
        }
        static::push($product, $row, false);

        return static::state($product->fresh());
    }

    /** What the rules would change on the Storefront product now. */
    protected static function pending(Product $product, object $row): Collection
    {
        $rules   = static::current($product);
        $updates = [];
        if ($rules['push_price'] && (float) $product->unit_price > 0) {
            $updates += ['price' => (int) round((float) $product->unit_price), 'sale_price' => (int) round((float) $product->sale_price), 'is_on_sale' => (float) $product->sale_price > 0 ? 1 : 0];
        }
        if ($rules['push_name']) {
            $updates += ['name' => $product->name];
        }
        if (($rules['push_name'] || $rules['push_images']) && $product->description) {
            $updates += ['description' => $product->description];
        }
        if ($rules['push_images'] && $product->photo_uuid) {
            $updates += ['primary_image_uuid' => $product->photo_uuid];
        }
        if ($rules['push_availability']) {
            $updates += ['is_available' => !$rules['hide_when_out'] || static::sellable($product, $rules) > 0 ? 1 : 0];
        }

        return collect($updates)->filter(fn ($value, $key) => (string) $row->{$key} !== (string) $value);
    }

    protected static function push(Product $product, object $row, bool $isQuiet): void
    {
        $free    = static::sellable($product, static::current($product));
        $changed = static::pending($product, $row);
        if ($changed->isNotEmpty()) {
            static::table('products')->where('uuid', $row->uuid)->update($changed->all() + ['updated_at' => now()]);
        }
        $words = ['price' => 'price', 'sale_price' => 'sale price', 'is_on_sale' => null, 'name' => 'name', 'description' => 'description', 'primary_image_uuid' => 'image', 'is_available' => 'availability'];
        static::log($product, $isQuiet ? 'pushed' : 'synced', $changed->isEmpty() ? "Everything was already in step ({$free} available)." : 'Updated ' . ($changed->keys()->map(fn ($key) => $words[$key])->filter()->implode(', ') ?: 'price') . " ({$free} available).");
    }

    /**
     * Give variants their Storefront choice: an option's id, `create` to make one, or null to
     * leave it unsold there.
     *
     * @param array<string, ?string> $map
     */
    public static function map(Product $product, array $map): void
    {
        $chosen = array_filter($map, fn ($option) => $option && $option !== 'create');
        if (count($chosen) !== count(array_unique($chosen))) {
            throw new \RuntimeException('Two variants are mapped to the same Storefront choice.');
        }
        if (array_diff($chosen, array_column(static::options((string) $product->storefront_product_uuid), 'uuid'))) {
            throw new \RuntimeException('One of those choices is not on this Storefront product any more.');
        }
        if ($chosen && ProductVariant::whereIn('storefront_variant_uuid', $chosen)->where('product_uuid', '!=', $product->uuid)->exists()) {
            throw new \RuntimeException('One of those choices is linked to another product.');
        }
        $product->variants()->whereIn('uuid', array_keys($map))->update(['storefront_variant_uuid' => null]);
        foreach ($product->variants()->whereIn('uuid', array_keys($map))->get() as $variant) {
            $option = $map[$variant->uuid] === 'create' ? static::createOption($product, $variant) : $map[$variant->uuid];
            if ($option) {
                $variant->forceFill(['storefront_variant_uuid' => $option])->save();
            }
        }
        static::log($product, 'mapped', count(array_filter($map)) . ' of ' . count($map) . ' variants mapped.');
    }

    /** Storefront shows a choice by name, with what it adds to the price. */
    protected static function createOption(Product $product, ProductVariant $variant): string
    {
        $group  = 'Fleetbase\Storefront\Models\ProductVariant';
        $option = 'Fleetbase\Storefront\Models\ProductVariantOption';
        $parent = $group::where('product_uuid', $product->storefront_product_uuid)->orderBy('id')->first() ?? $group::create(['product_uuid' => $product->storefront_product_uuid, 'name' => collect((array) data_get($product->meta, 'options', []))->pluck('name')->implode(' and ') ?: 'Variant', 'is_required' => true, 'is_multiselect' => false, 'min' => 1, 'max' => 1]);

        return $option::create(['product_variant_uuid' => $parent->uuid, 'name' => $variant->name, 'additional_cost' => $variant->unit_price === null ? 0 : max(0, (int) round((float) $variant->unit_price - (float) $product->unit_price))])->uuid;
    }

    /**
     * Each variant with the choice it maps to, or the best guess and how it was made: the
     * option carries the SKU, or the same name. A single value only counts when the product
     * varies by one thing, so "Zinc" is never offered to both Zinc variants.
     */
    public static function guesses(Product $product, string $storefrontProduct): array
    {
        $options = collect(static::options($storefrontProduct));
        $isHere  = $product->storefront_product_uuid === $storefrontProduct;
        $plain   = fn ($text) => preg_replace('/[^\pL\pN]+/u', '', mb_strtolower((string) $text));
        $taken   = $isHere ? $product->variants()->whereNotNull('storefront_variant_uuid')->pluck('storefront_variant_uuid')->all() : [];
        $rows    = $product->variants()->orderBy('created_at')->get()->map(function ($variant) use ($options, $plain, $isHere, &$taken) {
            $values = array_values((array) $variant->option_values);
            $names  = collect([$variant->name, implode('', $values), implode('', array_reverse($values))])->when(count($values) === 1, fn ($list) => $list->push($values[0]))->map($plain)->filter();
            $free   = $options->reject(fn ($option) => in_array($option['uuid'], $taken, true));
            $bySku  = $variant->sku ? $free->first(fn ($option) => in_array($plain($variant->sku), [$plain($option['name']), $plain($option['sku'])], true)) : null;
            $guess  = $bySku ?? $free->first(fn ($option) => $names->contains($plain($option['name'])));
            $mapped = $isHere ? $variant->storefront_variant_uuid : null;
            if (!$mapped && $guess) {
                $taken[] = $guess['uuid'];
            }

            return ['uuid' => $variant->uuid, 'name' => $variant->name, 'sku' => $variant->sku, 'available' => (int) $variant->inventories()->sum('available_quantity'), 'mapped' => $mapped, 'suggested' => $mapped ? null : ($guess['uuid'] ?? null), 'match' => $mapped ? 'mapped' : ($guess ? ($bySku ? 'sku' : 'name') : null)];
        });

        return ['variants' => $rows, 'options' => $options->values(), 'unmatched' => $options->reject(fn ($option) => $rows->pluck('mapped')->merge($rows->pluck('suggested'))->contains($option['uuid']))->values()];
    }

    /** What the Storefront tab shows. */
    public static function state(Product $product): array
    {
        if (!static::installed()) {
            return ['installed' => false, 'linked' => false];
        }
        $row        = static::linked($product);
        $rules      = static::current($product);
        $warehouses = Inventory::with('warehouse:uuid,name')->where('product_uuid', $product->uuid)->where(fn ($query) => $query->whereNull('status')->orWhere('status', 'active'))->selectRaw('warehouse_uuid, SUM(available_quantity) as available')->groupBy('warehouse_uuid')->toBase()->pluck('available', 'warehouse_uuid');
        $made       = static::event($product, ['linked', 'created']);
        $pushed     = static::event($product, ['synced', 'pushed', 'linked', 'created']);
        $state      = [
            'installed'  => true,
            'linked'     => (bool) $product->storefront_product_uuid,
            'missing'    => $product->storefront_product_uuid && !$row,
            'rules'      => $rules,
            'log'        => array_reverse((array) data_get($product->meta, 'storefront.log', [])),
            'available'  => static::sellable($product, $rules),
            'stores'     => static::stores(),
            'warehouses' => Warehouse::where('company_uuid', $product->company_uuid)->orderBy('name')->get(['uuid', 'name'])->map(fn ($warehouse) => ['uuid' => $warehouse->uuid, 'name' => $warehouse->name, 'available' => (int) ($warehouses[$warehouse->uuid] ?? 0), 'is_counted' => !$rules['warehouses'] || in_array($warehouse->uuid, $rules['warehouses'], true)])->values(),
            'linked_at'  => $made['at'] ?? null,
            'linked_by'  => $made['by'] ?? null,
            'synced_at'  => $pushed['at'] ?? null,
        ];
        if (!$row) {
            return $state;
        }
        $store = static::table('stores')->where('uuid', $row->store_uuid)->first(['uuid', 'public_id', 'name', 'currency']);
        $holds = static::holds($product);

        return $state + [
            'product'  => ['uuid' => $row->uuid, 'id' => $row->public_id, 'name' => $row->name, 'sku' => $row->sku, 'price' => $row->price !== null ? (float) $row->price : null, 'currency' => $row->currency, 'status' => $row->status, 'is_available' => (bool) $row->is_available, 'updated_at' => $row->updated_at],
            'store'    => $store,
            'in_sync'  => static::pending($product, $row)->isEmpty(),
            'catalogs' => static::catalogs($row->uuid),
            'options'  => static::options($row->uuid),
            'unmapped' => $product->variants()->whereNull('storefront_variant_uuid')->count(),
            'holds'    => $holds->map(fn ($hold) => ['id' => $hold->public_id, 'uuid' => $hold->uuid, 'quantity' => (int) $hold->quantity, 'expires_at' => $hold->expires_at, 'at' => $hold->reserved_at ?? $hold->created_at])->values(),
        ];
    }

    /** The choices a shopper makes on the Storefront product, which is what a variant maps to. */
    public static function options(string $storefrontProduct): array
    {
        return static::table('product_variant_options as o')->join('product_variants as v', 'v.uuid', '=', 'o.product_variant_uuid')->where('v.product_uuid', $storefrontProduct)->whereNull('v.deleted_at')->whereNull('o.deleted_at')->orderBy('v.id')->orderBy('o.id')
            ->get(['o.uuid', 'o.name', 'o.meta', 'v.name as variant', 'o.additional_cost'])->map(fn ($row) => ['uuid' => $row->uuid, 'name' => $row->name, 'sku' => data_get(json_decode($row->meta ?? 'null', true), 'sku'), 'variant' => $row->variant, 'label' => trim("{$row->variant} · {$row->name}", ' ·'), 'additional_cost' => (float) $row->additional_cost])->all();
    }

    /** Units shoppers can buy: what the counted warehouses have free, less the buffer. */
    public static function sellable(Product $product, array $rules): int
    {
        $free = (int) Inventory::where('product_uuid', $product->uuid)->where(fn ($query) => $query->whereNull('status')->orWhere('status', 'active'))->when($rules['warehouses'], fn ($query, $warehouses) => $query->whereIn('warehouse_uuid', $warehouses))->sum('available_quantity');

        return max(0, $free - (int) $rules['buffer']);
    }

    /** Active holds that came from Storefront checkouts. */
    public static function holds(Product $product): Collection
    {
        return InventoryReservation::where('product_uuid', $product->uuid)->where('status', 'active')->get()->filter(fn ($hold) => data_get($hold->meta, 'source') === 'storefront' || data_get($hold->meta, 'storefront_product_uuid') || data_get($hold->meta, 'storefront_context_uuid'))->values();
    }

    public static function log(Product $product, string $event, string $message): void
    {
        $log   = (array) data_get($product->meta, 'storefront.log', []);
        $log[] = ['event' => $event, 'message' => $message, 'at' => now()->toIso8601String(), 'by' => DB::table('users')->where('uuid', session('user'))->value('name')];
        static::write($product, 'log', array_slice($log, -self::LOG));
    }

    protected static function write(Product $product, string $key, array $value): void
    {
        $meta                      = (array) $product->meta;
        $meta['storefront']        = (array) ($meta['storefront'] ?? []);
        $meta['storefront'][$key]  = $value;
        $product->forceFill(['meta' => $meta])->saveQuietly();
    }

    protected static function linked(Product $product): ?object
    {
        return $product->storefront_product_uuid ? static::table('products')->where('uuid', $product->storefront_product_uuid)->whereNull('deleted_at')->first() : null;
    }

    protected static function catalogs(string $product): array
    {
        $rows       = static::table('catalog_category_products')->where('product_uuid', $product)->whereNull('deleted_at')->get(['catalog_category_uuid', 'is_available']);
        $categories = Category::whereIn('uuid', $rows->pluck('catalog_category_uuid'))->get(['uuid', 'name', 'owner_uuid'])->keyBy('uuid');
        $catalogs   = static::table('catalogs')->whereIn('uuid', $categories->pluck('owner_uuid'))->whereNull('deleted_at')->get(['uuid', 'name', 'status'])->keyBy('uuid');

        return $rows->map(function ($row) use ($categories, $catalogs) {
            $category = $categories->get($row->catalog_category_uuid);
            $catalog  = $catalogs->get($category?->owner_uuid);

            return $catalog ? ['name' => $catalog->name, 'category' => $category->name, 'status' => $catalog->status, 'is_available' => (bool) $row->is_available] : null;
        })->filter()->values()->all();
    }

    protected static function name(): string
    {
        return config('storefront.connection.db', 'storefront');
    }
}
