<?php

namespace Fleetbase\Storefront\Models;

use Fleetbase\Casts\Json;
use Fleetbase\Traits\HasUuid;

/** One thing the order sync did, or could not do. */
class PalletSyncLog extends StorefrontModel
{
    use HasUuid;

    protected $table = 'pallet_sync_logs';

    protected $fillable = ['company_uuid', 'map_uuid', 'order_uuid', 'order_id', 'checkout_uuid', 'sales_order_uuid', 'event', 'result', 'data', 'expires_at'];

    protected $casts = ['data' => Json::class, 'expires_at' => 'datetime'];
}
