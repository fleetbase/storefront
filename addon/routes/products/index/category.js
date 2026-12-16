import StorefrontListRoute from '@fleetbase/storefront-engine/utils/list-route';
import { tracked } from '@glimmer/tracking';
import { inject as service } from '@ember/service';
import { action } from '@ember/object';

export default class ProductsIndexCategoryRoute extends StorefrontListRoute {
    @service store;
    @service currentUser;
    @service intl;
    @service abilities;
    @service hostRouter;
    @service notifications;
    @tracked categorySlug;

    queryParams = {
        page: { refreshModel: true },
        limit: { refreshModel: true },
        sort: { refreshModel: true },
        query: { refreshModel: true },
        public_id: { refreshModel: true },
        sku: { refreshModel: true },
        created_at: { refreshModel: true },
        updated_at: { refreshModel: true },
        status: { refreshModel: true },
        available: { refreshModel: true },
        stock: { refreshModel: true },
        on_sale: { refreshModel: true },
        recommended: { refreshModel: true },
        uncategorized: { refreshModel: true },
    };

    @action willTransition({ targetName }) {
        if (typeof targetName === 'string' && !targetName.startsWith('console.storefront.products.index.category')) {
            this.controllerFor('products.index').category = null;
        }
    }

    beforeModel() {
        if (this.abilities.cannot('storefront list product')) {
            this.notifications.warning(this.intl.t('common.unauthorized-access'));
            return this.hostRouter.transitionTo('console.storefront');
        }
    }

    model({ slug, ...params }) {
        this.categorySlug = slug;

        return this.store.query('product', {
            category_slug: slug,
            store_uuid: this.currentUser.getOption('activeStorefront'),
            ...params,
        });
    }

    setupController(controller) {
        const category = this.findCategoryFromSlug();
        controller.category = category;
        const productsController = this.controllerFor('products.index');
        productsController.category = category;
        // The status tabs and stock counts follow the open category.
        productsController.loadSummary.perform();
    }

    findCategoryFromSlug() {
        return this.store.peekAll('category').find((category) => {
            return category.get('slug') === this.categorySlug && category.get('for') === 'storefront_product';
        });
    }
}
