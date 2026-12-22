<?php

namespace Fleetbase\Storefront\Models;

use Fleetbase\Casts\Json;
use Fleetbase\Traits\HasUuid;

/** What Storefront and Pallet disagree on about an order, until somebody settles it. See Support\Pallet\Conflicts. */
class PalletSyncConflict extends StorefrontModel
{
    use HasUuid;

    protected $table = 'pallet_sync_conflicts';

    protected $fillable = ['company_uuid', 'map_uuid', 'order_uuid', 'order_id', 'sales_order_uuid', 'kind', 'data', 'status', 'resolution', 'resolved_by_uuid', 'resolved_at'];

    protected $casts = ['data' => Json::class, 'resolved_at' => 'datetime'];
}
