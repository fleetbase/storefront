import NetworkSettingsRoute from '../../../../../utils/network-settings-route';
import { inject as service } from '@ember/service';

export default class NetworksIndexNetworkSettingsGeneralRoute extends NetworkSettingsRoute {
    @service store;

    async setupController(controller) {
        super.setupController(...arguments);
        controller.orderConfigs = await this.store.findAll('order-config');
    }
}
