<?php

namespace Fleetbase\Storefront\Http\Filter;

use Fleetbase\FleetOps\Http\Filter\OrderFilter as FleetOpsOrderFilter;
use Fleetbase\FleetOps\Models\ServiceArea;
use Fleetbase\Storefront\Support\Storefront;

class FoodTruckFilter extends FleetOpsOrderFilter
{
    public function queryForInternal()
    {
        $this->builder->where('company_uuid', $this->session->get('company'));
    }

    /**
     * Trucks of the storefront in the session: a store's, or a network's own and those of its
     * active member stores, whichever organization they belong to.
     */
    public function queryForPublic()
    {
        $session = $this->session;
        $this->builder->where(function ($query) use ($session) {
            Storefront::scopeToStorefrontOwners($query, 'store_uuid', $session);

            if ($session->get('storefront_network')) {
                $query->orWhere('network_uuid', $session->get('storefront_network'));
            }
        });
    }

    public function storefront($storefront)
    {
        $this->builder->whereHas(
            'store',
            function ($query) use ($storefront) {
                $query->where('public_id', $storefront);
            }
        );
    }

    /**
     * Trucks run by any store that is a member of the network.
     */
    public function network(?string $network)
    {
        $this->builder->where(function ($query) use ($network) {
            $query->where('network_uuid', $network)->orWhereHas(
                'store.networks',
                function ($memberQuery) use ($network) {
                    $memberQuery->where('network_uuid', $network);
                }
            );
        });
    }

    /**
     * Only the trucks a network owns itself, not its member stores'.
     */
    public function ownedByNetwork(?string $network)
    {
        $this->builder->where('network_uuid', $network);
    }

    public function serviceArea(string $serviceAreaId)
    {
        $matchingServiceAreaIds = ServiceArea::on(config('fleetbase.connection.db'))
            ->where(function ($query) use ($serviceAreaId) {
                $query->where('public_id', $serviceAreaId)
                    ->orWhere('uuid', $serviceAreaId);
            })
            ->pluck('uuid')
            ->toArray();

        $this->builder->whereIn('service_area_uuid', $matchingServiceAreaIds);
    }

    public function withDeleted()
    {
        $this->builder->withTrashed();
    }
}
