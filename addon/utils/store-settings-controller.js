import RecordSettingsController from './record-settings-controller';

/** A settings page of the active store (General, Branding, Checkout rules, Alerts, Order messages). */
export default class StoreSettingsController extends RecordSettingsController {
    settingsRoutePrefix = 'console.storefront.settings.';
    uploadKeyType = 'storefront:store';
    savedMessageKey = 'storefront.settings.save-bar.saved-toast';
}
