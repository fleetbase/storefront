import Route from '@ember/routing/route';
import { inject as service } from '@ember/service';
import { all } from 'rsvp';

/**
 * The catalog editor: a catalog edited as a container of categories, products, hours and
 * the stores and trucks that serve it.
 */
export default class CatalogsIndexEditRoute extends Route {
    @service store;
    @service storefront;
    @service intl;
    @service abilities;
    @service hostRouter;
    @service notifications;

    beforeModel() {
        if (this.abilities.cannot('storefront view catalog')) {
            this.notifications.warning(this.intl.t('common.unauthorized-access'));
            return this.hostRouter.transitionTo('console.storefront.catalogs');
        }
    }

    /**
     * The catalog itself is the model, so the crumb, window bar and taskbar tab name it
     * (Catalogs › Everyday Delivery Catalog, not "Edit"). The store's products, stores and
     * trucks the editor picks from load beside it.
     */
    async model({ public_id }) {
        const storeId = this.storefront.getActiveStore('id');
        const [catalog, products, stores, trucks] = await all([
            this.store.findRecord('catalog', public_id, { reload: true }),
            this.store.query('product', { limit: -1, store_uuid: storeId }).catch(() => []),
            this.store.query('store', { limit: 300 }).catch(() => []),
            this.store.query('food-truck', { store_uuid: storeId, limit: -1 }).catch(() => []),
        ]);

        this.options = { products, stores, trucks };

        return catalog;
    }

    setupController(controller, catalog) {
        super.setupController(...arguments);
        const toArray = (list) => list?.toArray?.() ?? Array.from(list ?? []);
        const { products, stores, trucks } = this.options ?? {};

        controller.catalog = catalog;
        controller.products = toArray(products);
        controller.stores = toArray(stores);
        controller.trucks = toArray(trucks);
        controller.selectedCategory = catalog.categories?.firstObject ?? null;
        controller.snapshot();
    }

    resetController(controller, isExiting) {
        if (isExiting) {
            controller.selectedCategory = null;
            controller.isPickerOpen = false;
            controller.pickerSelection = [];
        }
    }
}
