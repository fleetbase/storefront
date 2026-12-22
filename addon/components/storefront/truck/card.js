import Component from '@glimmer/component';
import { get } from '@ember/object';
import { catalogServingNow } from './panel';
import truckPresence from '../../../utils/truck-presence';

/**
 * A truck (the `food-truck` resource) on the shared card anatomy: a map tile of
 * where its vehicle last reported, the vehicle and its driver, and what matters
 * to a store: what it sells now (its presence), where it serves and today's
 * orders. `@compact` (a network's board) leaves out the tile and the buttons.
 */
export default class StorefrontTruckCardComponent extends Component {
    /** Opens the truck from its title, when the page gives a way to. */
    get openTruck() {
        return typeof this.args.onOpen === 'function' ? () => this.args.onOpen(this.truck) : null;
    }

    get truck() {
        return this.args.truck ?? this.args.foodTruck ?? this.args.resource;
    }

    get vehicle() {
        return get(this.truck, 'vehicle');
    }

    get status() {
        return get(this.truck, 'status') ?? 'inactive';
    }

    get isActive() {
        return this.status === 'active';
    }

    /** The driver Fleet-Ops assigned to the vehicle, when it has one. */
    get driverName() {
        const vehicle = this.vehicle;

        if (!vehicle) {
            return null;
        }

        return get(vehicle, 'driver_name') ?? get(vehicle, 'driver.name') ?? null;
    }

    /** Orders fulfilled from this truck today, as the API counts them. */
    get ordersToday() {
        return Number(get(this.truck, 'today.orders') ?? 0);
    }

    /** The vehicle's name, else its plate, else the truck's id. */
    get name() {
        return get(this.truck, 'vehicle.display_name') ?? get(this.truck, 'vehicle.plate_number') ?? get(this.truck, 'public_id');
    }

    get isOnline() {
        return Boolean(get(this.truck, 'vehicle.online'));
    }

    /** Revenue from this truck's orders today, in the store's currency. */
    get revenueToday() {
        return Number(get(this.truck, 'today.revenue') ?? 0);
    }

    get currency() {
        return get(this.truck, 'today.currency') ?? get(this.truck, 'store_summary.currency') ?? 'USD';
    }

    get serviceAreaName() {
        return get(this.truck, 'service_area.name');
    }

    get zoneName() {
        return get(this.truck, 'zone.name');
    }

    get catalogs() {
        const catalogs = get(this.truck, 'catalogs');

        return catalogs ? catalogs.slice() : [];
    }

    get storeName() {
        return get(this.truck, 'store_summary.name');
    }

    /** The assigned catalogs within their hours right now. */
    get servingCatalogs() {
        return this.catalogs.filter((catalog) => get(catalog, 'status') !== 'draft' && catalogServingNow(catalog));
    }

    /** What the store needs to know at a glance: serving which catalog, active with nothing to sell, or inactive. */
    get presence() {
        return truckPresence(this.truck);
    }
}
