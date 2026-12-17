<?php

namespace Fleetbase\Storefront\Http\Filter;

use Fleetbase\Http\Filter\Filter;
use Fleetbase\Storefront\Support\Storefront;

class ReviewFilter extends Filter
{
    /**
     * Reviews of the storefront in the session: a store's, or those of a network's active member
     * stores, whichever organization they belong to.
     */
    public function queryForPublic()
    {
        Storefront::scopeToStorefrontOwners($this->builder, 'subject_uuid', $this->session);
    }
}
