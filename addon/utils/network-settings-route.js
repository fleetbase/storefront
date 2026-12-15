import Route from '@ember/routing/route';

/** A settings page that edits the open network; the controller notes its saved values on entry. */
export default class NetworkSettingsRoute extends Route {
    model() {
        return this.modelFor('networks.index.network');
    }

    setupController(controller) {
        super.setupController(...arguments);
        controller.prepare();
    }
}
