<?php

namespace Fleetbase\Storefront\Models;

use Fleetbase\Casts\Json;
use Fleetbase\Traits\HasUuid;

/** A store, a network, or a store's orders in one network, with the Pallet warehouse they ship from and the rules. See Support\Pallet\StoreMaps. */
class PalletStoreMap extends StorefrontModel
{
    use HasUuid;

    protected $table = 'pallet_store_maps';

    protected $fillable = ['company_uuid', 'store_uuid', 'network_uuid', 'warehouse_uuid', 'rules', 'is_active', 'started_at', 'created_by_uuid'];

    protected $casts = ['rules' => Json::class, 'is_active' => 'boolean', 'started_at' => 'datetime'];
}
