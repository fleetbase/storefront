import Component from '@glimmer/component';
import { inject as service } from '@ember/service';
import { action } from '@ember/object';
import { next } from '@ember/runloop';
import { TRUCKS_LAYER } from './backdrop-map';

/**
 * `Storefront::Truck::MapLayer` — puts a trucks page's trucks on the canvas backdrop
 * (`Storefront::Truck::BackdropMap`) while it renders, and takes them off when it goes.
 * Renders nothing. While it renders the page claims no window (`storefront.showsBackdropMap`),
 * so the map takes the pointer around the page's floating panel.
 *
 * `@trucks`, `@onSelect(truck)`, `@onOpenVehicle(truck)`.
 */
export default class StorefrontTruckMapLayerComponent extends Component {
    @service backdrop;
    @service storefront;

    @action show() {
        // After render: the storefront window reads it in the same render.
        next(() => {
            if (this.storefront) {
                this.storefront.showsBackdropMap = true;
            }
        });
        this.update();
    }

    @action update() {
        this.backdrop?.request?.(this, {
            layers: [{ type: TRUCKS_LAYER, trucks: this.args.trucks ?? [], onSelect: this.args.onSelect, onOpenVehicle: this.args.onOpenVehicle }],
        });
    }

    @action release() {
        this.backdrop?.release?.(this);
        next(() => {
            if (this.storefront && !this.storefront.isDestroying) {
                this.storefront.showsBackdropMap = false;
            }
        });
    }
}
