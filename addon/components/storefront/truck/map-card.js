import Component from '@glimmer/component';
import { get } from '@ember/object';
import truckPresence from '../../../utils/truck-presence';

/**
 * A truck's card on the trucks map: its vehicle, driver, presence and where it serves.
 * `@variant="tooltip"` is the hover card (no actions), `"row"` a row of the map page's list; otherwise it is the marker's popover,
 * with Open truck (`@onOpen`) and, given `@onOpenVehicle`, Open vehicle.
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

    get serviceAreaName() {
        return get(this.truck, 'service_area.name');
    }

    get zoneName() {
        return get(this.truck, 'zone.name');
    }

    get ordersToday() {
        return Number(get(this.truck, 'today.orders') ?? 0);
    }

    get isTooltip() {
        return this.args.variant === 'tooltip';
    }

    /** A row in the map page's list: the head and presence only. */
    get isRow() {
        return this.args.variant === 'row';
    }
}
