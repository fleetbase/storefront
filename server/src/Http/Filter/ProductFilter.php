<?php

namespace Fleetbase\Storefront\Http\Filter;

use Fleetbase\Http\Filter\Filter;
use Fleetbase\Models\Category;
use Fleetbase\Storefront\Models\Product;
use Fleetbase\Storefront\Support\CategoryTree;
use Fleetbase\Storefront\Support\Storefront;
use Fleetbase\Support\Http;

class ProductFilter extends Filter
{
    public function queryForInternal()
    {
        $this->builder->where('company_uuid', $this->session->get('company'));
        $this->builder->select('products.*')->addSelect(['catalogs_count' => Product::catalogsCountQuery()]);
    }

    /**
     * Products of the storefront in the session: a store's, or those of a network's active member
     * stores, whichever organization they belong to.
     */
    public function queryForPublic()
    {
        Storefront::scopeToStorefrontOwners($this->builder, 'store_uuid', $this->session);
    }

    public function query(?string $query)
    {
        $this->builder->search($query);
    }

    public function categorySlug(?string $categorySlug)
    {
        $category = Category::where(['slug' => $categorySlug, 'for' => 'storefront_product'])->first();

        // A category lists its own products and those of every category under it.
        if ($category) {
            $this->builder->whereIn('category_uuid', CategoryTree::withDescendants($category));
        }
    }

    public function status(string|array $status)
    {
        $statuses = is_array($status) ? $status : array_filter(explode(',', $status));

        if ($statuses) {
            $this->builder->whereIn('status', $statuses);
        }
    }

    public function category(?string $category)
    {
        // The console filters by category uuid; the public API's `category` is a public id,
        // which the v1 ProductController resolves itself.
        if (!Http::isInternalRequest($this->request)) {
            return;
        }

        $this->builder->whereIn('category_uuid', CategoryTree::withDescendants($category));
    }

    /**
     * Products with no category: the ones a draft card tells the operator to file.
     */
    public function uncategorized($flag)
    {
        if (filter_var($flag, FILTER_VALIDATE_BOOLEAN)) {
            $this->builder->whereNull('category_uuid');
        }
    }

    public function available($flag)
    {
        $this->builder->where('is_available', filter_var($flag, FILTER_VALIDATE_BOOLEAN));
    }

    /**
     * Smart groups: `out` (cannot be sold now) or `low` (at or under the low stock threshold).
     */
    public function stock(string $state)
    {
        match ($state) {
            'out'   => $this->builder->outOfStock(),
            'low'   => $this->builder->lowStock(),
            default => null,
        };
    }

    public function onSale($flag)
    {
        $this->builder->where('is_on_sale', filter_var($flag, FILTER_VALIDATE_BOOLEAN));
    }

    public function recommended($flag)
    {
        $this->builder->where('is_recommended', filter_var($flag, FILTER_VALIDATE_BOOLEAN));
    }

    /**
     * Products sold by the stores of a network, for network-owned promotions and catalogs.
     */
    public function network(string $network)
    {
        $this->builder->whereHas('store.networks', function ($query) use ($network) {
            $query->where('network_uuid', $network);
        });
    }
}
