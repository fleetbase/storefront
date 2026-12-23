import Route from '@ember/routing/route';
import { inject as service } from '@ember/service';

/** The store's locations with their hours. */
export default class SettingsLocationsRoute extends Route {
    @service store;
    @service storefront;

    model() {
        const storeId = this.storefront?.activeStore?.id;

        return storeId ? this.store.query('store-location', { store: storeId, with: ['hours'] }) : [];
    }
}
