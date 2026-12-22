import Route from '@ember/routing/route';
import { inject as service } from '@ember/service';

/** The network's payment gateways. The network record loads without them, so they load each time the page opens. */
export default class NetworksIndexNetworkSettingsGatewaysRoute extends Route {
    @service store;
    @service abilities;

    model() {
        return this.modelFor('networks.index.network');
    }

    async afterModel(network) {
        const gateways = this.abilities.can('storefront list gateway') ? await this.store.query('gateway', { owner_uuid: network.id, limit: -1 }) : [];
        network.set('gateways', gateways.toArray?.() ?? gateways);
    }
}
