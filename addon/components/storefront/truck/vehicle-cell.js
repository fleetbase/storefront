import Component from '@glimmer/component';
import { action, get } from '@ember/object';

/**
 * A truck's vehicle as a table cell (`@row` is the truck): its name opens the truck through the
 * column's `action`, and under it the vehicle's make and model and its plate.
 */
export default class StorefrontTruckVehicleCellComponent extends Component {
    get truck() {
        return this.args.row;
    }

    get avatarUrl() {
        return get(this.truck, 'vehicle.avatar_url');
    }

    get name() {
        return get(this.truck, 'vehicle.display_name') ?? get(this.truck, 'vehicle.plate_number') ?? get(this.truck, 'public_id');
    }

    get isOnline() {
        return Boolean(get(this.truck, 'vehicle.online'));
    }

    /** Make and model, then the plate: `Hyundai Porter II · 2471 УНБ`. */
    get detail() {
        const vehicle = get(this.truck, 'vehicle');
        if (!vehicle) {
            return null;
        }
        const model = [get(vehicle, 'make'), get(vehicle, 'model')].filter(Boolean).join(' ');
        const plate = get(vehicle, 'plate_number');

        return [model, plate !== this.name ? plate : null].filter(Boolean).join(' · ') || null;
    }

    @action open(event) {
        event?.stopPropagation?.();
        this.args.column?.action?.(this.truck);
    }
}
