import Controller, { inject as controller } from '@ember/controller';
import { inject as service } from '@ember/service';
import { alias } from '@ember/object/computed';
import { action } from '@ember/object';

/** The network's payment gateways; the dialogs are the store's (`settings.gateways`). */
export default class NetworksIndexNetworkSettingsGatewaysController extends Controller {
    @controller('settings.gateways') gatewaysController;
    @service notifications;
    @service intl;
    @service store;

    @alias('model.gateways') gateways;

    @action createGateway() {
        const gateway = this.store.createRecord('gateway', {
            owner_uuid: this.model.id,
            owner_type: 'storefront:network',
        });

        this.editGateway(gateway, {
            title: this.intl.t('storefront.networks.index.network.index.create-new-payment-gateway'),
            acceptButtonText: this.intl.t('storefront.networks.index.network.index.save-gateway'),
            confirm: async (modal) => {
                modal.startLoading();

                try {
                    await gateway.save();
                    this.notifications.success(this.intl.t('storefront.networks.index.network.index.new-gateway-add-network'));
                    this.gateways.pushObject(gateway);
                } catch (error) {
                    modal.stopLoading();
                    this.notifications.serverError(error);
                }
            },
            decline: (modal) => {
                gateway.destroyRecord();
                modal.done();
            },
        });
    }

    /** The store's dialog saves the gateway and reports errors; only the message differs. */
    @action editGateway(gateway, options) {
        options = options ?? {};

        if (!options.successNotification) {
            options.successNotification = this.intl.t('storefront.networks.index.network.index.payment-gateway-changes-success');
        }

        return this.gatewaysController.editGateway(gateway, options);
    }

    @action deleteGateway() {
        return this.gatewaysController.deleteGateway(...arguments);
    }
}
