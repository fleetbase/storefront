<?php

namespace Fleetbase\Storefront\Http\Controllers\v1;

use Fleetbase\Http\Controllers\Controller;
use Fleetbase\Storefront\Http\Resources\FoodTruck as FoodTruckResource;
use Fleetbase\Storefront\Models\FoodTruck;
use Fleetbase\Storefront\Models\Network;
use Fleetbase\Storefront\Support\Storefront;
use Fleetbase\Storefront\Support\StorefrontSocket;
use Fleetbase\Support\SocketCluster\SocketToken;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Http\Request;

class FoodTruckController extends Controller
{
    /**
     * Query for Food Truck resources.
     *
     * @return \Illuminate\Http\Response
     */
    public function query(Request $request)
    {
        $limit     = $request->input('limit', false);
        $offset    = $request->input('offset', false);
        $storeIds  = static::storeUuidsForStorefront();
        $networkId = session('storefront_network');
        if (empty($storeIds) && !$networkId) {
            return FoodTruckResource::collection([]);
        }

        $results = FoodTruck::queryWithRequestCached($request, function (&$query) use ($limit, $offset, $storeIds, $networkId) {
            static::whereShownByStorefront($query, $storeIds, $networkId);
            $query->with(['store', 'network', 'vehicle', 'zone', 'serviceArea', 'catalogs']);

            if ($limit) {
                $query->limit($limit);
            }

            if ($offset) {
                $query->offset($offset);
            }
        });

        return FoodTruckResource::collection($results);
    }

    /**
     * POST storefront/v1/food-trucks/socket-token: a token anyone browsing the app (guest or
     * signed in) can use to follow this storefront's food trucks live.
     *
     * Authenticated with the store or network key alone. The token may subscribe to the vehicle
     * channels of the trucks this storefront shows and to nothing else. It lasts 30 minutes;
     * fetch a new one to pick up trucks added since.
     *
     * Answers 404 while socket authentication is not configured, or when the storefront has no
     * food truck with a vehicle: in both cases the app has nothing to authenticate for.
     */
    public function socketToken(Request $request)
    {
        if (!SocketToken::enabled()) {
            return response()->apiError(__('storefront::api.food_trucks.not_found'), 404);
        }

        $storefront = Storefront::about();
        $storeIds   = static::storeUuidsForStorefront();
        $networkId  = session('storefront_network');

        if (!$storefront || (empty($storeIds) && !$networkId)) {
            return response()->apiError(__('storefront::api.food_trucks.not_found'), 404);
        }

        $query = FoodTruck::query()->whereNotNull('vehicle_uuid')->with('vehicle:uuid,public_id');
        static::whereShownByStorefront($query, $storeIds, $networkId);
        $channels = StorefrontSocket::foodTruckChannels($query->latest('updated_at')->limit(StorefrontSocket::FOOD_TRUCK_LIMIT)->get());

        if ($channels === []) {
            return response()->apiError(__('storefront::api.food_trucks.not_found'), 404);
        }

        return response()->json(array_merge(
            SocketToken::issue(StorefrontSocket::foodTruckPrincipal($storefront, $channels)),
            ['channels' => $channels]
        ));
    }

    /**
     * Limits a food-truck query to the trucks this storefront shows. A network app shows its
     * member stores' trucks and the trucks the network runs itself.
     */
    protected static function whereShownByStorefront($query, array $storeIds, ?string $networkId): void
    {
        $query->where(function ($ownership) use ($storeIds, $networkId) {
            $ownership->whereIn('store_uuid', $storeIds);

            if ($networkId) {
                $ownership->orWhere('network_uuid', $networkId);
            }
        });
    }

    /**
     * The stores whose food trucks this storefront shows: a store's own, or in a network
     * every member store's, so a network can run trucks alongside its stores.
     *
     * @return array<string>
     */
    protected static function storeUuidsForStorefront(): array
    {
        if (session('storefront_store')) {
            return [session('storefront_store')];
        }

        if (session('storefront_network')) {
            $network = Network::where('uuid', session('storefront_network'))->first();

            return $network ? $network->activeStores()->pluck('stores.uuid')->all() : [];
        }

        return [];
    }

    /**
     * Finds a single Storefront FoodTruck resources.
     *
     * @return \Fleetbase\Http\Resources\EntityCollection
     */
    public function find($id)
    {
        // find for the food truck
        try {
            $foodTruck = FoodTruck::findRecordOrFail($id);
        } catch (ModelNotFoundException $exception) {
            return response()->error(__('storefront::api.food_trucks.not_found'));
        }

        // Only a truck of this storefront: its own, a network member store's, or one the network runs itself.
        $ownedByNetwork = session('storefront_network') && $foodTruck->network_uuid === session('storefront_network');
        if (!$ownedByNetwork && !in_array($foodTruck->store_uuid, static::storeUuidsForStorefront(), true)) {
            return response()->error(__('storefront::api.food_trucks.not_found'), 404);
        }

        $foodTruck->loadMissing(['store', 'vehicle', 'zone', 'serviceArea', 'catalogs']);

        // response the product resource
        return new FoodTruckResource($foodTruck);
    }
}
