<?php

namespace Fleetbase\Storefront\Support;

use Fleetbase\FleetOps\Models\Contact;
use Fleetbase\FleetOps\Models\Driver;
use Fleetbase\FleetOps\Models\Entity;
use Fleetbase\FleetOps\Models\Order;
use Fleetbase\FleetOps\Models\Payload;
use Fleetbase\FleetOps\Models\Place;
use Fleetbase\Storefront\Mail\StorefrontNetworkInvite;
use Fleetbase\Storefront\Models\Network;
use Fleetbase\Storefront\Models\Store;
use Fleetbase\Storefront\Notifications\StorefrontOrderAccepted;
use Fleetbase\Storefront\Notifications\StorefrontOrderActivity;
use Fleetbase\Storefront\Notifications\StorefrontOrderBalancePaid;
use Fleetbase\Storefront\Notifications\StorefrontOrderCanceled;
use Fleetbase\Storefront\Notifications\StorefrontOrderCompleted;
use Fleetbase\Storefront\Notifications\StorefrontOrderCreated;
use Fleetbase\Storefront\Notifications\StorefrontOrderDriverAssigned;
use Fleetbase\Storefront\Notifications\StorefrontOrderEnroute;
use Fleetbase\Storefront\Notifications\StorefrontOrderItemUnavailable;
use Fleetbase\Storefront\Notifications\StorefrontOrderNearby;
use Fleetbase\Storefront\Notifications\StorefrontOrderPreparing;
use Fleetbase\Storefront\Notifications\StorefrontOrderReadyForPickup;
use Fleetbase\Storefront\Notifications\StorefrontOrderUpdated;
use Fleetbase\Support\MailPreviews;
use Fleetbase\Support\MailSamples;

/**
 * Storefront's emails, for core's MailPreviews (System admin › Messaging › Previews).
 */
class StorefrontMailPreviews
{
    public static function register(): void
    {
        // Core releases before the previews do not have the registry
        class_exists(MailPreviews::class) && static::registerSamples();
    }

    protected static function registerSamples(): void
    {
        MailPreviews::register('Storefront', [
            [
                'class'  => StorefrontNetworkInvite::class,
                'name'   => 'Network invite',
                'group'  => 'Store',
                'sent'   => 'When a store is invited to a network',
                'to'     => 'The email addresses invited',
                'sample' => fn () => new StorefrontNetworkInvite(MailSamples::invite(MailSamples::model(Network::class, ['name' => 'Harbour Market']))),
            ],
            [
                'class'  => StorefrontOrderCreated::class,
                'name'   => 'New order',
                'group'  => 'Store',
                'sent'   => 'When an order is placed',
                'to'     => 'The store\'s alerted staff',
                'sample' => fn () => new StorefrontOrderCreated(static::order()),
            ],
            [
                'class'  => StorefrontOrderAccepted::class,
                'name'   => 'Order accepted',
                'group'  => 'Customer',
                'sent'   => 'When the store accepts the order',
                'to'     => 'The customer',
                'sample' => fn () => new StorefrontOrderAccepted(static::order()),
            ],
            [
                'class'  => StorefrontOrderPreparing::class,
                'name'   => 'Order being prepared',
                'group'  => 'Customer',
                'sent'   => 'When the store starts on the order',
                'to'     => 'The customer',
                'sample' => fn () => new StorefrontOrderPreparing(static::order()),
            ],
            [
                'class'  => StorefrontOrderReadyForPickup::class,
                'name'   => 'Ready for pickup',
                'group'  => 'Customer',
                'sent'   => 'When a pickup order is ready',
                'to'     => 'The customer',
                'sample' => fn () => new StorefrontOrderReadyForPickup(static::order()),
            ],
            [
                'class'  => StorefrontOrderDriverAssigned::class,
                'name'   => 'Driver assigned',
                'group'  => 'Customer',
                'sent'   => 'When a driver takes the order',
                'to'     => 'The customer',
                'sample' => fn () => new StorefrontOrderDriverAssigned(static::order()),
            ],
            [
                'class'  => StorefrontOrderEnroute::class,
                'name'   => 'Order on its way',
                'group'  => 'Customer',
                'sent'   => 'When the driver sets off',
                'to'     => 'The customer',
                'sample' => fn () => new StorefrontOrderEnroute(static::order()),
            ],
            [
                'class'  => StorefrontOrderNearby::class,
                'name'   => 'Driver nearby',
                'group'  => 'Customer',
                'sent'   => 'When the driver is close',
                'to'     => 'The customer',
                'sample' => fn () => new StorefrontOrderNearby(static::order(), 600, 240),
            ],
            [
                'class'  => StorefrontOrderCompleted::class,
                'name'   => 'Order completed',
                'group'  => 'Customer',
                'sent'   => 'When the order is delivered or collected',
                'to'     => 'The customer',
                'sample' => fn () => new StorefrontOrderCompleted(static::order()),
            ],
            [
                'class'  => StorefrontOrderCanceled::class,
                'name'   => 'Order canceled',
                'group'  => 'Customer',
                'sent'   => 'When the order is canceled',
                'to'     => 'The customer',
                'sample' => fn () => new StorefrontOrderCanceled(static::order()),
            ],
            [
                'class'  => StorefrontOrderUpdated::class,
                'name'   => 'Order changed',
                'group'  => 'Customer',
                'sent'   => 'When the store changes the order',
                'to'     => 'The customer',
                'sample' => fn () => new StorefrontOrderUpdated(static::order(), 'Oat milk was swapped for soy milk.'),
            ],
            [
                'class'  => StorefrontOrderItemUnavailable::class,
                'name'   => 'Item unavailable',
                'group'  => 'Customer',
                'sent'   => 'When an item in the order has run out',
                'to'     => 'The customer',
                'sample' => fn () => new StorefrontOrderItemUnavailable(static::order(), 'Oat milk'),
            ],
            [
                'class'  => StorefrontOrderActivity::class,
                'name'   => 'Order activity',
                'group'  => 'Customer',
                'sent'   => 'When an order reaches a step of the store\'s own workflow',
                'to'     => 'The customer',
                'sample' => fn () => new StorefrontOrderActivity(static::order(), 'Quality check', 'Your items are being checked before they leave.'),
            ],
            [
                'class'  => StorefrontOrderBalancePaid::class,
                'name'   => 'Balance paid',
                'group'  => 'Customer',
                'sent'   => 'When the rest of an order is paid',
                'to'     => 'The customer',
                'sample' => fn () => new StorefrontOrderBalancePaid(static::order(), 1200),
            ],
        ]);
    }

    protected static function order(): Order
    {
        return MailSamples::model(Order::class, [
            'uuid'         => MailSamples::COMPANY_UUID,
            'public_id'    => 'order_sample',
            'company_uuid' => MailSamples::COMPANY_UUID,
            'meta'         => ['storefront_id' => 'store_sample', 'subtotal' => 2400, 'delivery_fee' => 350, 'tip' => 0, 'delivery_tip' => 0, 'total' => 2750, 'currency' => 'USD'],
        ], [
            'storefront'     => MailSamples::model(Store::class, ['public_id' => 'store_sample', 'name' => 'Corner Grocer', 'currency' => 'USD', 'timezone' => 'Asia/Singapore']),
            'customer'       => MailSamples::model(Contact::class, ['name' => 'Sam Okafor', 'phone' => '+6560000000']),
            'driverAssigned' => MailSamples::model(Driver::class, ['public_id' => 'driver_sample'], ['user' => MailSamples::user(['name' => 'Jordan Reyes'])]),
            'payload'        => MailSamples::model(Payload::class, [], [
                'dropoff'  => MailSamples::model(Place::class, ['street1' => '12 Harbour Street', 'city' => 'Singapore', 'country' => 'SG']),
                'entities' => collect([MailSamples::model(Entity::class, ['name' => 'Sourdough loaf']), MailSamples::model(Entity::class, ['name' => 'Oat milk'])]),
            ]),
        ]);
    }
}
