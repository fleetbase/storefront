import RecordSettingsController from './record-settings-controller';

/** A settings page of the open network (General, Branding, Checkout rules, Alerts). */
export default class NetworkSettingsController extends RecordSettingsController {
    settingsRoutePrefix = 'console.storefront.networks.index.network.settings.';
    uploadKeyType = 'storefront:network';
    savedMessageKey = 'storefront.networks.index.network.index.change-network-saved';
}
