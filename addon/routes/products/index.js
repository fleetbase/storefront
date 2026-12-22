import Route from '@ember/routing/route';
import { inject as service } from '@ember/service';
import { action } from '@ember/object';

export default class ProductsIndexRoute extends Route {
    @service store;
    @service currentUser;
    @service intl;
    @service abilities;
    @service hostRouter;
    @service notifications;

    setupController(controller, model, transition) {
        super.setupController(controller, model, transition);
        // The view (Table or Grid) is remembered per user; a link that names one keeps it.
        controller.restoreViewMode(transition?.to?.queryParams?.view);
        controller.loadSummary.perform();
    }

    /** Leaving the category (for All products or a smart group) clears it; switching to another keeps the header on the new one while it loads. */
    @action willTransition(transition) {
        if (!String(transition?.targetName ?? '').includes('products.index.category')) {
            this.controller.category = null;
        }
    }

    beforeModel() {
        if (this.abilities.cannot('storefront list product')) {
            this.notifications.warning(this.intl.t('common.unauthorized-access'));
            return this.hostRouter.transitionTo('console.storefront');
        }
    }

    // The categories for the sidebar. The page's own query params (view mode, sort, status
    // tab) belong to the product list, never to this query.
    model() {
        return this.store.query('category', {
            for: 'storefront_product',
            owner_uuid: this.currentUser.getOption('activeStorefront'),
            limit: -1,
        });
    }
}
