import StoreSettingsRoute from '../../utils/store-settings-route';

export default class SettingsGeneralRoute extends StoreSettingsRoute {
    async setupController(controller) {
        super.setupController(...arguments);
        controller.orderConfigs = await this.store.findAll('order-config');
    }
}
