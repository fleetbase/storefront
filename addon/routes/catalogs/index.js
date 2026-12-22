import StorefrontListRoute from '@fleetbase/storefront-engine/utils/list-route';
import { inject as service } from '@ember/service';

export default class CatalogsIndexRoute extends StorefrontListRoute {
    @service store;
    @service storefront;
    @service intl;
    @service abilities;
    @service hostRouter;
    @service notifications;

    queryParams = {
        query: { refreshModel: true },
    };

    beforeModel() {
        if (this.abilities.cannot('storefront list catalog')) {
            this.notifications.warning(this.intl.t('common.unauthorized-access'));
            return this.hostRouter.transitionTo('console.storefront');
        }
    }

    model({ query }) {
        return this.store.query('catalog', { query, store_uuid: this.storefront.getActiveStore('id') });
    }

    setupController(controller, model, transition) {
        super.setupController(...arguments);
        controller.restoreView(transition?.to?.queryParams?.view);
    }
}
