<?php

namespace Fleetbase\Storefront\Support\Pallet;

use Fleetbase\Pallet\Models\Product;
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
    }

    /** What the link did, as events of the product's Activity tab. */
    protected static function timeline(Product $product): array
    {
        return collect((array) data_get($product->meta, 'storefront.log', []))->map(fn ($row, $index) => [
            'kind' => 'storefront', 'group' => 'storefront', 'id' => "storefront-{$index}", 'event' => $row['event'], 'message' => $row['message'], 'by' => $row['by'] ?? null, 'at' => $row['at'],
        ])->values()->all();
    }
}
