import NetworkSettingsController from '../../../../../utils/network-settings-controller';
import { tracked } from '@glimmer/tracking';

/** The network's General settings: name, description, defaults and contact. */
export default class NetworksIndexNetworkSettingsGeneralController extends NetworkSettingsController {
    @tracked orderConfigs = [];
}
