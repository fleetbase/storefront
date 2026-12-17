<?php

namespace Fleetbase\Storefront\Support;

use Fleetbase\FleetOps\Models\Contact;
use Fleetbase\Models\Company;
use Fleetbase\Storefront\Models\Checkout;
use Fleetbase\Storefront\Models\Network;
use Fleetbase\Storefront\Models\Store;
use Fleetbase\Support\SocketCluster\SocketPrincipal;
use Fleetbase\Support\SocketCluster\SocketToken;

/**
 * Storefront's part of realtime socket authentication.
 *
 * Mints the principals storefront owns — `customer` (a signed-in storefront customer),
 * `checkout` (whoever started a checkout, guest or not, limited by `scp` to that
 * checkout's channel) and the food-truck viewer (anyone browsing the app, limited by
 * `scp` to the vehicle channels of the storefront's food trucks) — and authorizes the
 * two channel prefixes it owns: `storefront.{store|network}` and `checkout.{checkout}`.
 *
 * Storefront keys have no test mode, so every storefront principal is `live`.
 */
class StorefrontSocket
{
    /**
     * Storefront keys carry no live/test distinction.
     */
    public const ENV = 'live';

    /**
     * Builds the `customer` principal for a customer signed in to a store or network.
     */
    public static function customerPrincipal(Contact $customer, Store|Network $storefront): SocketPrincipal
    {
        return SocketPrincipal::fromClaims([
            'kind' => 'customer',
            'sub'  => $customer->uuid,
            'cid'  => $storefront->company_uuid,
            'cpid' => static::companyPublicId($storefront->company_uuid),
            'env'  => static::ENV,
            // The user uuid lets the customer join chats they take part in, such as their
            // order chat with the driver: core authorizes chat channels by participant user.
            'ids'  => array_values(array_filter([$customer->uuid, $customer->public_id, $customer->user_uuid])),
            'adm'  => false,
            'scp'  => null,
            'sid'  => $storefront->uuid,
        ]);
    }

    /**
     * Builds the `checkout` principal: it may only ever subscribe to its own checkout channel.
     */
    public static function checkoutPrincipal(Checkout $checkout): SocketPrincipal
    {
        return SocketPrincipal::fromClaims([
            'kind' => 'checkout',
            'sub'  => $checkout->uuid,
            'cid'  => $checkout->company_uuid,
            'cpid' => static::companyPublicId($checkout->company_uuid),
            'env'  => static::ENV,
            'ids'  => [$checkout->uuid, $checkout->public_id],
            'adm'  => false,
            'scp'  => [static::checkoutChannel($checkout)],
            'sid'  => $checkout->store_uuid ?? $checkout->network_uuid,
        ]);
    }

    /**
     * The most food trucks one viewer token covers, so the token stays a reasonable size.
     */
    public const FOOD_TRUCK_LIMIT = 100;

    /**
     * Builds the food-truck viewer principal: it may subscribe to the listed vehicle channels
     * of this storefront's food trucks and nothing else, so it can hold no customer data.
     *
     * It uses core's `tracking` kind, the kind for public viewers limited by `scp`.
     *
     * @param array<string> $channels
     */
    public static function foodTruckPrincipal(Store|Network $storefront, array $channels): SocketPrincipal
    {
        return SocketPrincipal::fromClaims([
            'kind' => 'tracking',
            'sub'  => 'food-trucks:' . $storefront->uuid,
            'cid'  => $storefront->company_uuid,
            'cpid' => static::companyPublicId($storefront->company_uuid),
            'env'  => static::ENV,
            'ids'  => [],
            'adm'  => false,
            'scp'  => array_values(array_unique($channels)),
            'sid'  => $storefront->uuid,
        ]);
    }

    /**
     * The channels a food truck's live position is published on: its vehicle's, by uuid and public id.
     *
     * @return array<string>
     */
    public static function foodTruckChannels(iterable $foodTrucks): array
    {
        $channels = [];

        foreach ($foodTrucks as $foodTruck) {
            $vehicle = $foodTruck->vehicle;

            if (!$vehicle) {
                continue;
            }

            foreach ([$vehicle->uuid, $vehicle->public_id] as $id) {
                if (is_string($id) && $id !== '') {
                    $channels[] = 'vehicle.' . $id;
                }
            }
        }

        return array_values(array_unique($channels));
    }

    /**
     * Mints the socket token returned with an initialized checkout, or null while socket auth is disabled.
     */
    public static function checkoutToken(Checkout $checkout): ?array
    {
        if (!SocketToken::enabled()) {
            return null;
        }

        return SocketToken::issue(static::checkoutPrincipal($checkout));
    }

    /**
     * The channel checkout progress is published on.
     */
    public static function checkoutChannel(Checkout $checkout): string
    {
        return 'checkout.' . $checkout->public_id;
    }

    /**
     * Registers storefront's channel resolvers with core-api's socket channel registry.
     *
     * @param \Fleetbase\Support\SocketCluster\SocketChannelRegistry $registry
     */
    public static function registerChannels($registry): void
    {
        $registry->register('storefront', \Closure::fromCallable([static::class, 'authorizeStorefront']));
        $registry->register('checkout', \Closure::fromCallable([static::class, 'authorizeCheckout']));
    }

    /**
     * `storefront.{id}` — id is a store or network uuid, public id or key.
     *
     * Only console users and API credentials of the storefront's company. The channel
     * carries the events of every order and customer of the store, so a customer may not
     * subscribe: a customer follows their own orders on `order.{id}` instead.
     */
    public static function authorizeStorefront(SocketPrincipal $principal, string $id, string $channel): bool
    {
        $storefront = static::findStorefront($id);

        if (!$storefront || !$storefront->company_uuid || $storefront->company_uuid !== $principal->cid) {
            return false;
        }

        return $principal->isCompanyScoped();
    }

    /**
     * `checkout.{id}` — id is a checkout uuid or public id.
     *
     * Console users and API credentials may subscribe to their own company's
     * checkouts; a customer only to checkouts they own. A `checkout` principal never
     * reaches here: its `scp` already limits it to its own channel.
     */
    public static function authorizeCheckout(SocketPrincipal $principal, string $id, string $channel): bool
    {
        $checkout = Checkout::select(['uuid', 'public_id', 'company_uuid', 'owner_uuid'])
            ->where(function ($query) use ($id) {
                $query->where('uuid', $id)->orWhere('public_id', $id);
            })
            ->first();

        if (!$checkout || !$checkout->company_uuid || $checkout->company_uuid !== $principal->cid) {
            return false;
        }

        if ($principal->isCompanyScoped()) {
            return true;
        }

        if ($principal->kind === 'customer') {
            return $checkout->owner_uuid !== null && $checkout->owner_uuid === $principal->sub;
        }

        return false;
    }

    /**
     * Finds a store, then a network, by uuid, public id or key.
     */
    protected static function findStorefront(string $id): Store|Network|null
    {
        foreach ([Store::class, Network::class] as $model) {
            $storefront = $model::select(['uuid', 'company_uuid'])
                ->where(function ($query) use ($id) {
                    $query->where('uuid', $id)->orWhere('public_id', $id)->orWhere('key', $id);
                })
                ->first();

            if ($storefront) {
                return $storefront;
            }
        }

        return null;
    }

    protected static function companyPublicId(?string $companyUuid): ?string
    {
        if (!$companyUuid) {
            return null;
        }

        return Company::where('uuid', $companyUuid)->value('public_id');
    }
}
