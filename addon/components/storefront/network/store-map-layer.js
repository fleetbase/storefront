import Component from '@glimmer/component';
import { inject as service } from '@ember/service';
import { action } from '@ember/object';
import { next } from '@ember/runloop';
import { STORES_LAYER } from '../truck/backdrop-map';

/**
 * `Storefront::Network::StoreMapLayer` — puts a network's stores on the canvas backdrop
 * (`Storefront::Truck::BackdropMap`) while it renders, and takes them off when it goes. Renders
 * nothing. While it renders the page claims no window (`storefront.showsBackdropMap`), so the map
 * takes the pointer around the page's floating panel.
 *
 * `@stores` (`[{ store, latlng, address, currency }]`), `@onSelect(store)`, `@onManage(store)`.
 */
export default class StorefrontNetworkStoreMapLayerComponent extends Component {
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
            layers: [{ type: STORES_LAYER, stores: this.args.stores ?? [], onSelect: this.args.onSelect, onManage: this.args.onManage }],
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
