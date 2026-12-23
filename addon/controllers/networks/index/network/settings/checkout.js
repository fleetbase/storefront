import NetworkSettingsController from '../../../../../utils/network-settings-controller';
import getPodMethods from '@fleetbase/ember-core/utils/get-pod-methods';

/** The network's Checkout rules, across its stores. */
export default class NetworksIndexNetworkSettingsCheckoutController extends NetworkSettingsController {
    podMethods = getPodMethods();
}
