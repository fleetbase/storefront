<?php

namespace Fleetbase\Storefront\Http\Filter;

use Fleetbase\Http\Filter\CategoryFilter;
use Fleetbase\Storefront\Support\Storefront;

class StorefrontCategoryFilter extends CategoryFilter
{
    /**
     * The categories the storefront in the session owns: a store's, or a network's own and
     * those of its active member stores, whichever organization they belong to.
     */
    public function queryForPublic()
    {
        Storefront::scopeToStorefrontOwners($this->builder, 'owner_uuid', $this->session, true);
    }
}
