import StorefrontListRoute from '@fleetbase/storefront-engine/utils/list-route';
import { inject as service } from '@ember/service';
import { set } from '@ember/object';

export default class NetworksIndexNetworkStoresRoute extends StorefrontListRoute {
    @service store;
    @service hostRouter;
    @service fetch;

    queryParams = {
        category: { refreshModel: true },
        storeQuery: { refreshModel: true },
    };

    get network() {
        return this.modelFor('networks.index.network');
    }

    model(params = {}) {
        return this.store.query('store', { network: this.network.id, with_category: 1, ...params });
    }

    async setupController(controller, model) {
        super.setupController(controller, model);

        // set the network to controller
        controller.network = this.network;
        controller.invitations = (await this.network.loadInvitations().catch(() => [])) ?? [];
        controller.categories = (await this.store.query('category', { owner_uuid: this.network.id, for: 'storefront_network', limit: -1 }).catch(() => []))?.toArray?.() ?? [];

        // The overview endpoint already computes each member's last-7-day orders and revenue, and their shares.
        const overview = await this.fetch.get(`networks/${this.network.id}/overview`, {}, { namespace: 'storefront/int/v1' }).catch(() => null);
        const statsByStore = new Map((overview?.members ?? overview?.store_stats ?? []).map((member) => [member.public_id, member]));
        const members = model?.toArray?.() ?? Array.from(model ?? []);
        members.forEach((store) => {
            const stats = statsByStore.get(store.public_id);
            set(store, 'orders_7d', stats?.orders_7d ?? 0);
            set(store, 'share', stats?.share ?? 0);
            set(store, 'revenue_7d', stats?.revenue_7d ?? 0);
            set(store, 'revenue_share', stats?.revenue_share ?? 0);
        });

        // set the cateogry if set
        const { category: categoryId } = this.paramsFor(this.routeName);
        if (categoryId) {
            controller.category = categoryId;
        }
    }
}
