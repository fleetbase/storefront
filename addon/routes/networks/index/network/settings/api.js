import Route from '@ember/routing/route';

export default class NetworksIndexNetworkSettingsApiRoute extends Route {
    model() {
        return this.modelFor('networks.index.network');
    }
}
