<?php

namespace Fleetbase\Storefront\Support\Pallet;

use Fleetbase\FleetOps\Models\Order;
use Fleetbase\Pallet\Models\Warehouse;
use Fleetbase\Pallet\Support\Warehouses;
use Fleetbase\Storefront\Models\PalletOrderSync;
use Fleetbase\Storefront\Models\PalletStoreMap;
use Fleetbase\Storefront\Models\PalletSyncConflict;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Schema;

/**
 * Which store or network ships from which Pallet warehouse, and by what rules. A store nobody mapped has nothing to do
 * with Pallet: its orders stay in Storefront.
 */
class StoreMaps
{
    /** `paid`: once the order is paid, and an order paid on delivery when it is placed. `placed`: every order when it is placed. */
    public const CREATE_ON = ['paid', 'placed'];

    public const RULES = ['reserve' => true, 'hold_minutes' => 30, 'create_on' => 'paid', 'convert' => true, 'edits' => true, 'status_back' => true, 'push' => true];

    protected static ?bool $isReady = null;

    /** Pallet is installed and the tables are there. */
    public static function ready(): bool
    {
        if (static::$isReady === null) {
            try {
                static::$isReady = Extension::installed() && Schema::connection(config('storefront.connection.db'))->hasTable('pallet_store_maps');
            } catch (\Throwable $e) {
                return false;
            }
        }

        return static::$isReady;
    }

    /** Ask again whether the tables exist (tests create them). */
    public static function flush(): void
    {
        static::$isReady = null;
    }

    public static function rules(?PalletStoreMap $map): array
    {
        return array_merge(self::RULES, array_intersect_key((array) $map?->rules, self::RULES));
    }

    /** The map that says most about a store's orders: its own in this network, else all of its own, else the whole network's. */
    public static function for(?string $store, ?string $network = null): ?PalletStoreMap
    {
        if (!$store && !$network) {
            return null;
        }
        $maps = PalletStoreMap::where('is_active', true)->where(fn ($any) => $any->when($store, fn ($query) => $query->orWhere('store_uuid', $store))->when($network, fn ($query) => $query->orWhere(fn ($whole) => $whole->whereNull('store_uuid')->where('network_uuid', $network))))->get();

        return ($network ? $maps->first(fn ($map) => $map->store_uuid === $store && $map->network_uuid === $network) : null)
            ?? $maps->first(fn ($map) => $map->store_uuid && $map->store_uuid === $store && !$map->network_uuid)
            ?? ($network ? $maps->first(fn ($map) => !$map->store_uuid && $map->network_uuid === $network) : null);
    }

    public static function forOrder(Order $order): ?PalletStoreMap
    {
        $store   = $order->getMeta('storefront_id');
        $network = $order->getMeta('storefront_network_id');
        $map     = static::for(
            $store ? ProductLink::table('stores')->where('public_id', $store)->value('uuid') : null,
            $network ? ProductLink::table('networks')->where('public_id', $network)->value('uuid') : null
        );

        // a warehouse of one organization never ships the orders of another
        return $map && $map->company_uuid === $order->company_uuid ? $map : null;
    }

    public static function find(string $id): PalletStoreMap
    {
        return PalletStoreMap::where('company_uuid', session('company'))->where('uuid', $id)->first() ?? throw new \RuntimeException('This store is not mapped any more.');
    }

    /** Every store with how it is mapped, mapped ones first. */
    public static function rows(): array
    {
        $maps       = PalletStoreMap::where('company_uuid', session('company'))->orderBy('id')->get();
        $stores     = ProductLink::table('stores')->where('company_uuid', session('company'))->whereNull('deleted_at')->orderBy('name')->get(['uuid', 'name'])->keyBy('uuid');
        $networks   = static::networks()->keyBy('uuid');
        $warehouses = Warehouse::withOnly([])->whereIn('uuid', $maps->pluck('warehouse_uuid')->unique())->pluck('name', 'uuid');
        $conflicts  = PalletSyncConflict::where('company_uuid', session('company'))->where('status', 'open')->selectRaw('map_uuid, count(*) as open')->groupBy('map_uuid')->toBase()->pluck('open', 'map_uuid');
        $failed     = PalletOrderSync::where('company_uuid', session('company'))->where('state', 'failed')->selectRaw('map_uuid, count(*) as failed')->groupBy('map_uuid')->toBase()->pluck('failed', 'map_uuid');
        $last       = PalletOrderSync::whereIn('id', PalletOrderSync::where('company_uuid', session('company'))->selectRaw('max(id)')->groupBy('map_uuid'))->get()->keyBy('map_uuid');

        $rows = $maps->filter(fn ($map) => !$map->store_uuid || isset($stores[$map->store_uuid]))->map(fn ($map) => [
            'uuid'       => $map->uuid,
            'store'      => $map->store_uuid ? ['uuid' => $map->store_uuid, 'name' => $stores[$map->store_uuid]->name] : null,
            'network'    => $map->network_uuid ? ['uuid' => $map->network_uuid, 'name' => $networks[$map->network_uuid]->name ?? null] : null,
            'warehouse'  => ['uuid' => $map->warehouse_uuid, 'name' => $warehouses[$map->warehouse_uuid] ?? null],
            'rules'      => static::rules($map),
            'is_active'  => (bool) $map->is_active,
            'started_at' => $map->started_at?->toIso8601String(),
            'last'       => isset($last[$map->uuid]) ? ['id' => $last[$map->uuid]->order_id, 'at' => $last[$map->uuid]->created_at?->toIso8601String()] : null,
            'conflicts'  => (int) ($conflicts[$map->uuid] ?? 0),
            'failed'     => (int) ($failed[$map->uuid] ?? 0),
        ])->values();
        $mapped = $maps->pluck('store_uuid')->filter();

        return $rows->concat($stores->reject(fn ($store) => $mapped->contains($store->uuid))->map(fn ($store) => ['uuid' => null, 'store' => ['uuid' => $store->uuid, 'name' => $store->name], 'network' => null, 'warehouse' => null, 'rules' => null, 'is_active' => false, 'last' => null, 'conflicts' => 0, 'failed' => 0])->values())->all();
    }

    /** The stores whose orders ship from a warehouse, before it is closed or deleted. */
    public static function facts(Warehouse $warehouse): array
    {
        $names = collect(static::rows())->filter(fn ($row) => $row['is_active'] && data_get($row, 'warehouse.uuid') === $warehouse->uuid)->map(fn ($row) => data_get($row, 'store.name') ?? data_get($row, 'network.name'))->filter()->values();

        return $names->isEmpty() ? [] : [['name' => 'Storefront orders', 'text' => 'Ship from here: ' . $names->implode(', ')]];
    }

    /** A store ships from the warehouse it is mapped to, so another default changes nothing for it. */
    public static function whenDefault(): array
    {
        $count = PalletStoreMap::where('company_uuid', session('company'))->where('is_active', true)->count();

        return $count ? [['name' => 'Storefront orders', 'now' => $count === 1 ? "The store's own warehouse" : "Each store's own warehouse", 'after' => 'Stays the same']] : [];
    }

    protected static function networks(): Collection
    {
        return ProductLink::table('networks')->where('company_uuid', session('company'))->whereNull('deleted_at')->orderBy('name')->get(['uuid', 'name']);
    }

    /** What a map is made from: stores with the networks they sell in, networks and warehouses. */
    public static function choices(): array
    {
        $networks = static::networks();
        $pairs    = ProductLink::table('network_stores')->whereIn('network_uuid', $networks->pluck('uuid'))->whereNull('deleted_at')->get(['network_uuid', 'store_uuid'])->groupBy('store_uuid');
        $stores   = ProductLink::stores();
        $linked   = \Fleetbase\Pallet\Models\Product::withOnly([])->where('company_uuid', session('company'))->whereNotNull('storefront_product_uuid')->pluck('storefront_product_uuid')->all();
        $counts   = ProductLink::table('products')->whereIn('uuid', $linked)->whereNull('deleted_at')->selectRaw('store_uuid, count(*) as linked')->groupBy('store_uuid')->pluck('linked', 'store_uuid');

        return [
            'stores'     => $stores->map(fn ($store) => ['uuid' => $store->uuid, 'name' => $store->name, 'products' => $store->products, 'linked' => (int) ($counts[$store->uuid] ?? 0), 'networks' => ($pairs[$store->uuid] ?? collect())->pluck('network_uuid')->all()])->all(),
            'networks'   => $networks->all(),
            'warehouses' => Warehouse::withOnly([])->where('company_uuid', session('company'))->orderBy('name')->get(['uuid', 'name'])->map(fn ($warehouse) => ['uuid' => $warehouse->uuid, 'name' => $warehouse->name])->all(),
            'defaults'   => self::RULES,
        ];
    }

    /**
     * Map a store or a network, or change how it is mapped.
     *
     * @param array{store_uuid?: ?string, network_uuid?: ?string, warehouse_uuid?: string, rules?: array, is_active?: bool} $data
     */
    public static function save(?PalletStoreMap $map, array $data): PalletStoreMap
    {
        $map ??= new PalletStoreMap(['company_uuid' => session('company'), 'created_by_uuid' => session('user'), 'is_active' => true]);
        if (!$map->exists) {
            $store   = data_get($data, 'store_uuid');
            $network = data_get($data, 'network_uuid');
            if (!$store && !$network) {
                throw new \RuntimeException('Choose a store or a network.');
            }
            if ($store && !ProductLink::table('stores')->where('company_uuid', session('company'))->where('uuid', $store)->whereNull('deleted_at')->exists()) {
                throw new \RuntimeException('That store could not be found.');
            }
            if ($network && !static::networks()->contains('uuid', $network)) {
                throw new \RuntimeException('That network could not be found.');
            }
            if (PalletStoreMap::where('company_uuid', session('company'))->where('store_uuid', $store)->where('network_uuid', $network)->exists()) {
                throw new \RuntimeException('That is already mapped. Change its rules instead.');
            }
            $map->fill(['store_uuid' => $store, 'network_uuid' => $network]);
        }
        if (!empty($data['warehouse_uuid'])) {
            $map->warehouse_uuid = Warehouses::find($data['warehouse_uuid'])->uuid;
        }
        if (!$map->warehouse_uuid) {
            throw new \RuntimeException('Choose the warehouse its orders ship from.');
        }
        if (isset($data['rules'])) {
            $map->rules = static::clean(array_merge(static::rules($map), array_intersect_key((array) $data['rules'], self::RULES)));
        }
        if (array_key_exists('is_active', $data)) {
            $map->is_active = filter_var($data['is_active'], FILTER_VALIDATE_BOOLEAN);
        }
        // only what is placed from now on, also after it was off for a while
        if ($map->is_active && (!$map->exists || $map->isDirty('is_active'))) {
            $map->started_at = now();
        }
        $map->rules ??= self::RULES;
        $map->save();

        return $map;
    }

    protected static function clean(array $rules): array
    {
        foreach (self::RULES as $key => $default) {
            $rules[$key] = is_bool($default) ? filter_var($rules[$key], FILTER_VALIDATE_BOOLEAN) : $rules[$key];
        }
        $rules['hold_minutes'] = (int) $rules['hold_minutes'];
        if ($rules['hold_minutes'] < 1 || $rules['hold_minutes'] > 1440) {
            throw new \RuntimeException('A checkout holds stock between 1 minute and 24 hours.');
        }
        if (!in_array($rules['create_on'], self::CREATE_ON, true)) {
            throw new \RuntimeException('Choose when the sales order is created.');
        }

        return $rules;
    }
}
