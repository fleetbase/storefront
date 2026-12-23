import Controller, { inject as controller } from '@ember/controller';
import { inject as service } from '@ember/service';
import { alias } from '@ember/object/computed';
import { action } from '@ember/object';

/** The network's notification channels; the dialogs are the store's (`settings.notifications`). */
export default class NetworksIndexNetworkSettingsNotificationsController extends Controller {
    @controller('settings.notifications') notificationsController;
    @service notifications;
    @service intl;
    @service store;

    @alias('model.notification_channels') channels;

    @action createChannel() {
        const channel = this.store.createRecord('notification-channel', {
            owner_uuid: this.model.id,
            owner_type: 'storefront:network',
        });

        this.editChannel(channel, {
            title: this.intl.t('storefront.networks.index.network.index.create-new-notification-channel'),
            acceptButtonText: this.intl.t('storefront.networks.index.network.index.create-notification-channel'),
            confirm: (modal) => {
                modal.startLoading();

                return channel.save().then((channel) => {
                    this.notifications.success(this.intl.t('storefront.networks.index.network.index.notification-channel-add-network'));
                    this.channels.pushObject(channel);
                });
            },
            decline: (modal) => {
                channel.destroyRecord();
                modal.done();
            },
        });
    }

    @action editChannel(channel, options) {
        options = options ?? {};

        if (!options.confirm) {
            options.confirm = (modal) => {
                modal.startLoading();

                return channel.save().then(() => {
                    this.notifications.success(this.intl.t('storefront.networks.index.network.index.notification-channel-changes-save'));
                });
            };
        }

        return this.notificationsController.editChannel(channel, options);
    }

    @action deleteChannel() {
        return this.notificationsController.deleteChannel(...arguments);
    }

    @action testChannel() {
        return this.notificationsController.testChannel(...arguments);
    }
}
