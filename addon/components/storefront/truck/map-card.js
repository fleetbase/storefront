import Component from '@glimmer/component';
import { get } from '@ember/object';
import truckPresence from '../../../utils/truck-presence';

/**
 * A truck's row in the list beside the trucks map: its vehicle, driver and presence, and with
 * `@showOrders` its orders today.
 */
export default class StorefrontTruckMapCardComponent extends Component {
    get truck() {
        return this.args.truck;
    }

    get vehicle() {
        return get(this.truck, 'vehicle');
    }

    get name() {
        return get(this.truck, 'vehicle.display_name') ?? get(this.truck, 'vehicle.plate_number') ?? get(this.truck, 'public_id');
    }

    get driverName() {
        return get(this.truck, 'vehicle.driver_name') ?? get(this.truck, 'vehicle.driver.name') ?? null;
    }

    get isOnline() {
        return Boolean(get(this.truck, 'vehicle.online'));
    }

    get presence() {
        return truckPresence(this.truck);
    }

    get ordersToday() {
        return Number(get(this.truck, 'today.orders') ?? 0);
    }
}
