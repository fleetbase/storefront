import Route from '@ember/routing/route';
import { inject as service } from '@ember/service';

/** The network's notification channels. The network record loads without them, so they load each time the page opens. */
export default class NetworksIndexNetworkSettingsNotificationsRoute extends Route {
    @service store;
    @service abilities;

    model() {
        return this.modelFor('networks.index.network');
    }

    async afterModel(network) {
        const channels = this.abilities.can('storefront list notification-channel') ? await this.store.query('notification-channel', { owner_uuid: network.id, limit: -1 }) : [];
        network.set('notification_channels', channels.toArray?.() ?? channels);
    }
}
