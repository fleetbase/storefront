<?php

namespace Fleetbase\Storefront\Models;

use Fleetbase\Models\Category;

/**
 * A storefront's product or network category, read through the storefront's public API.
 *
 * Its own class only so core resolves Storefront's CategoryFilter for it: on a network, the
 * categories of member stores from other organizations must be listed too, which core's
 * CategoryFilter (scoped to the session company) would leave out.
 */
class StorefrontCategory extends Category
{
}
