<?php

namespace Fleetbase\Storefront\Models;

use Fleetbase\Casts\Json;
use Fleetbase\Traits\HasUuid;

/** How far a Storefront order and its Pallet sales order are in step. One per order. */
class PalletOrderSync extends StorefrontModel
{
    use HasUuid;

    protected $table = 'pallet_order_syncs';

    protected $fillable = ['company_uuid', 'map_uuid', 'order_uuid', 'order_id', 'checkout_uuid', 'sales_order_uuid', 'state', 'fields', 'data', 'tries'];

    protected $casts = ['fields' => Json::class, 'data' => Json::class, 'tries' => 'integer'];
}
