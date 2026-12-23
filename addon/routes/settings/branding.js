import StoreSettingsRoute from '../../utils/store-settings-route';

export default class SettingsBrandingRoute extends StoreSettingsRoute {
    afterModel(model) {
        model?.loadFiles();
    }
}
