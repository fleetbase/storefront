import Route from '@ember/routing/route';

export default class NetworksIndexNetworkSettingsAppReviewRoute extends Route {
    model() {
        return this.modelFor('networks.index.network');
    }
}
