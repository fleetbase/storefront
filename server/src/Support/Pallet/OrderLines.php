<?php

namespace Fleetbase\Storefront\Support\Pallet;

use Fleetbase\FleetOps\Models\Entity;
use Fleetbase\FleetOps\Models\Order;
use Fleetbase\LaravelMysqlSpatial\Types\Point;
use Fleetbase\Pallet\Models\Product;
use Fleetbase\Pallet\Models\SalesOrder;
use Fleetbase\Pallet\Support\OrderAllocation;
use Fleetbase\Support\Utils;
use Illuminate\Support\Collection;

/**
 * What a store sold, as Pallet has it: the linked product and variant of each item, and prices that add up to what the
 * customer paid. Discounts are in the line prices; delivery and tips are the order's shipping.
 */
class OrderLines
{
    /**
     * The Pallet product and variant behind items of a store.
     *
     * @param iterable<int, array{product_id: ?string, name: ?string, quantity: int, options: string[]}> $items
     *
     * @return array{found: Collection, missing: array<int, array{product: ?string, name: ?string, sku: ?string, why: string}>}
     */
    public static function resolve(iterable $items): array
    {
        $items   = collect($items);
        $sold    = ProductLink::table('products')->whereIn('public_id', $items->pluck('product_id')->filter()->unique())->get(['uuid', 'public_id', 'store_uuid', 'name', 'sku'])->keyBy('public_id');
        $mine    = Product::with('variants')->where('company_uuid', session('company'))->whereIn('storefront_product_uuid', $sold->pluck('uuid'))->get()->keyBy('storefront_product_uuid');
        $missing = [];
        $found   = $items->map(function ($item) use ($sold, $mine, &$missing) {
            $row     = $sold[$item['product_id'] ?? ''] ?? null;
            $product = $row ? $mine[$row->uuid] ?? null : null;
            $mapped  = $product ? $product->variants->whereNotNull('storefront_variant_uuid') : collect();
            $variant = $mapped->first(fn ($one) => in_array($one->storefront_variant_uuid, $item['options'], true));
            if (!$product || (!$variant && $product->variants->isNotEmpty())) {
                $missing[$item['product_id'] . '|' . implode(',', $item['options'])] = ['product' => $row?->uuid, 'store' => $row?->store_uuid, 'name' => $item['name'] ?? $row?->name, 'sku' => $row?->sku, 'why' => $product ? 'variant' : 'product', 'pallet' => $product?->public_id, 'quantity' => (int) $item['quantity']];

                return null;
            }

            return $item + ['key' => "{$product->uuid}|{$variant?->uuid}", 'product' => $product, 'variant' => $variant];
        })->filter()->values();

        return ['found' => $found, 'missing' => array_values($missing)];
    }

    /** Options of a cart line or an order item, by their ids. @return string[] */
    public static function options(mixed $variants): array
    {
        return collect((array) $variants)->map(fn ($option) => data_get($option, 'id') ?? data_get($option, 'uuid'))->filter()->values()->all();
    }

    /**
     * An order's items as lines of a sales order.
     *
     * @return array{lines: array<string, array>, missing: array, shipping: int, total: int}
     */
    public static function wanted(Order $order): array
    {
        $order->loadMissing(['payload.entities']);
        $items = collect(data_get($order, 'payload.entities', []))->filter(fn ($entity) => $entity->getMeta('product_id'))->map(fn ($entity) => [
            'product_id' => $entity->getMeta('product_id'), 'name' => $entity->name, 'quantity' => max(1, (int) $entity->getMeta('quantity', 1)), 'options' => static::options($entity->getMeta('variants', [])), 'subtotal' => (int) Utils::numbersOnly($entity->getMeta('subtotal', 0)),
        ])->values();
        ['found' => $found, 'missing' => $missing] = static::resolve($items);

        $total = (int) Utils::numbersOnly($order->getMeta('total', 0));
        $whole = (int) $items->sum('subtotal');
        $net   = max(0, min($total, $whole - max(0, (int) Utils::numbersOnly($order->getMeta('discount', 0)))));
        $left  = $net;
        $lines = [];
        $same  = $found->groupBy('key');
        foreach ($same as $key => $group) {
            $units = (int) $group->sum('quantity');
            $share = $key === $same->keys()->last() && !$missing ? $left : (int) round($whole > 0 ? $net * $group->sum('subtotal') / $whole : 0);
            $left -= $share;
            $lines[$key] = ['product_uuid' => $group[0]['product']->uuid, 'variant_uuid' => $group[0]['variant']?->uuid, 'name' => $group[0]['name'], 'quantity' => $units, 'unit_price' => round($share / $units, 4), 'total' => $share];
        }

        return ['lines' => $lines, 'missing' => $missing, 'shipping' => max(0, $total - $net), 'total' => $total];
    }

    /**
     * The lines of the sales order by the same keys. A substitute counts as what it replaces.
     *
     * @return array<string, array{quantity: int, items: Collection, unit_price: ?float}>
     */
    public static function current(SalesOrder $order): array
    {
        return $order->items()->with(['product', 'variant'])->orderBy('position')->orderBy('id')->get()->groupBy(function ($item) {
            $original = data_get($item->decision, 'substitute.original');

            return $original ? data_get($original, 'product_uuid') . '|' . data_get($original, 'variant_uuid') : "{$item->product_uuid}|{$item->variant_uuid}";
        })->map(fn ($items) => ['quantity' => (int) $items->sum(fn ($item) => (int) $item->quantity - OrderAllocation::closed($item)), 'items' => $items, 'unit_price' => $items[0]->unit_price === null ? null : (float) $items[0]->unit_price])->all();
    }

    /**
     * Lines whose units differ between the two. @return array<int, array{key: string, name: string, storefront: int, pallet: int}>.
     */
    public static function differences(array $wanted, array $current): array
    {
        $rows = [];
        foreach (array_unique([...array_keys($wanted), ...array_keys($current)]) as $key) {
            $there = (int) ($wanted[$key]['quantity'] ?? 0);
            $here  = (int) ($current[$key]['quantity'] ?? 0);
            if ($there !== $here) {
                $rows[] = ['key' => $key, 'name' => $wanted[$key]['name'] ?? $current[$key]['items'][0]->product?->name, 'storefront' => $there, 'pallet' => $here];
            }
        }

        return $rows;
    }

    /**
     * The order's items with other units, as Storefront's order editor takes them. Something that was taken off the
     * order comes back as it was sold.
     *
     * @param array<string, int> $units key → units the order should have
     */
    public static function itemsFor(Order $order, array $units): array
    {
        $read = fn ($entities) => collect($entities)->filter(fn ($entity) => $entity->getMeta('product_id'))->map(function ($entity) {
            $item = ['product_id' => $entity->getMeta('product_id'), 'name' => $entity->name, 'quantity' => max(1, (int) $entity->getMeta('quantity', 1)), 'options' => static::options($entity->getMeta('variants', []))];

            return ['entity' => $entity, 'quantity' => $item['quantity'], 'key' => static::resolve([$item])['found'][0]['key'] ?? null];
        })->values();
        $items = [];
        foreach ($read($order->payload->entities) as $one) {
            $take    = $one['key'] === null || !array_key_exists($one['key'], $units) ? $one['quantity'] : min($one['quantity'], $units[$one['key']]);
            $items[] = ['entity' => $one['entity']->public_id, 'quantity' => $take, 'key' => $one['key']];
            $one['key'] !== null && isset($units[$one['key']]) && $units[$one['key']] -= $take;
        }
        foreach (array_filter($units) as $key => $left) {
            $at = collect($items)->search(fn ($item) => $item['key'] === $key);
            if ($at !== false) {
                $items[$at]['quantity'] += $left;
                continue;
            }
            $gone             = $read(Entity::onlyTrashed()->where('payload_uuid', $order->payload_uuid)->orderByDesc('deleted_at')->get())->firstWhere('key', $key);
            $gone && $items[] = ['product' => $gone['entity']->getMeta('product_id'), 'variants' => (array) $gone['entity']->getMeta('variants', []), 'addons' => (array) $gone['entity']->getMeta('addons', []), 'quantity' => $left, 'key' => $key];
        }

        return array_map(fn ($item) => array_diff_key($item, ['key' => 1]), $items);
    }

    public static function address(Order $order): ?array
    {
        $place = $order->payload?->dropoff;
        if (!$place || $order->getMeta('is_pickup')) {
            return null;
        }
        $at = $place->location;

        return array_filter([
            'uuid' => $place->uuid, 'name' => $place->name ?: $order->customer?->name, 'line' => $place->street1 ?: null, 'line2' => $place->street2 ?: null, 'city' => $place->city ?: null, 'postcode' => $place->postal_code ?: null, 'country' => $place->country ?: null,
            'lat'  => $at instanceof Point ? (float) $at->getLat() : null, 'lng' => $at instanceof Point ? (float) $at->getLng() : null,
        ]) ?: null;
    }
}
