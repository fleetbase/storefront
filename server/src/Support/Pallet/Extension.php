<?php

namespace Fleetbase\Storefront\Support\Pallet;

use Fleetbase\Pallet\Models\Product;
use Fleetbase\Pallet\Models\SalesOrder;
use Fleetbase\Pallet\Models\SalesReturn;
use Fleetbase\Pallet\Models\Shipment;
use Fleetbase\Pallet\Models\Warehouse;
use Fleetbase\Pallet\Support\Extensions;

/**
 * Plugs Storefront into Pallet's server. Pallet has nothing of Storefront in it: what its product list, timeline,
 * export and settings know about stores is added here, and only when Pallet is installed.
 */
class Extension
{
    /** Meta keys the link keeps on a Pallet product. */
    public const META = ['storefront'];

    public static function installed(): bool
    {
        return class_exists(Extensions::class);
    }

    public static function register(): void
    {
        if (!static::installed()) {
            return;
        }

        Extensions::add(Extensions::PRODUCT_GROUPS, 'storefront-unlinked', fn ($products) => $products->whereNull('pallet_products.storefront_product_uuid'));
        Extensions::add(Extensions::PRODUCT_TIMELINE, 'storefront', fn (Product $product) => static::timeline($product));
        Extensions::add(Extensions::PRODUCT_EXPORT, 'storefront', ['label' => 'Storefront', 'value' => fn (Product $product) => $product->storefront_product_uuid ? 'Linked' : 'Not linked']);
        Extensions::add(Extensions::PRODUCT_META, 'storefront', self::META);
        Extensions::add(Extensions::CATEGORY_SETTINGS, 'storefront', ['storefront_category_uuid']);
        Extensions::add(Extensions::SETTINGS, 'storefront', ['push_availability' => true, 'hide_when_out' => false, 'reserve_on_order' => true, 'match_by' => 'sku', 'warehouse_uuid' => null]);

        // `?storefront=linked` on Pallet's product list, its export and its bulk changes
        Extensions::add(Extensions::PRODUCT_FILTERS, 'storefront', fn ($products, $state) => $state === 'linked' ? $products->whereNotNull('pallet_products.storefront_product_uuid') : $products->whereNull('pallet_products.storefront_product_uuid'));

        ProductLink::follow();
        static::registerOrders();
        Extensions::add(Extensions::WAREHOUSE_FACTS, 'storefront', fn (Warehouse $warehouse) => StoreMaps::ready() ? StoreMaps::facts($warehouse) : []);
        Extensions::add(Extensions::WAREHOUSE_DEFAULT, 'storefront', fn (Warehouse $next, ?Warehouse $now = null) => StoreMaps::ready() ? StoreMaps::whenDefault() : []);
    }

    /** What Pallet's sales orders, shipping and returns know about stores. */
    protected static function registerOrders(): void
    {
        Extensions::add(Extensions::SALES_CHANNELS, OrderSync::CHANNEL, ['label' => 'Storefront', 'icon' => 'store']);
        Extensions::add(Extensions::SALES_ROWS, 'storefront', fn (SalesOrder $order) => OrderView::row($order));
        Extensions::add(Extensions::SALES_DOCUMENT, 'storefront', fn (SalesOrder $order) => OrderView::document($order));
        Extensions::add(Extensions::SALES_TIMELINE, 'storefront', fn (SalesOrder $order) => OrderView::timeline($order));
        Extensions::add(Extensions::SALES_LOCKS, 'storefront', fn (SalesOrder $order) => StoreMaps::ready() ? OrderSync::locks($order) : []);
        Extensions::add(Extensions::SALES_FILTERS, 'storefront_sync', fn ($orders, $state) => OrderView::filter($orders, $state));
        Extensions::add(Extensions::SALES_EXPORT, 'storefront_order', ['label' => 'Storefront order', 'value' => fn (SalesOrder $order) => data_get($order->meta, 'storefront.order_id')]);
        Extensions::add(Extensions::SHIPPING_WRITES, 'storefront', fn (SalesOrder $order, ?Shipment $shipment = null) => StoreMaps::ready() ? StatusBack::writes($order, $shipment) : []);
        Extensions::add(Extensions::DELIVERY_ORDERS, 'storefront', fn (SalesOrder $order, Shipment $shipment) => StoreMaps::ready() ? array_filter([StatusBack::delivery($order, $shipment)]) : []);
        Extensions::add(Extensions::SHIPMENT_EVENTS, 'storefront', fn (Shipment $shipment, string $event) => StoreMaps::ready() ? StatusBack::shipment($shipment, $event) : null);
        Extensions::add(Extensions::RETURN_CREDITS, 'storefront', fn (SalesReturn $return, bool $isPreview = true) => StoreMaps::ready() ? StatusBack::credits($return, $isPreview) : []);
    }

    /** What the link did, as events of the product's Activity tab. */
    protected static function timeline(Product $product): array
    {
        return collect((array) data_get($product->meta, 'storefront.log', []))->map(fn ($row, $index) => [
            'kind' => 'storefront', 'group' => 'storefront', 'id' => "storefront-{$index}", 'event' => $row['event'], 'message' => $row['message'], 'by' => $row['by'] ?? null, 'at' => $row['at'],
        ])->values()->all();
    }
}
