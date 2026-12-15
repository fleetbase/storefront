import StoreSettingsController from '../../utils/store-settings-controller';
import getPodMethods from '@fleetbase/console/utils/get-pod-methods';

/** The store's Checkout rules: online, pickup, tips, minimum order, cash on delivery, tax, auto accept and dispatch, proof of delivery. */
export default class SettingsCheckoutController extends StoreSettingsController {
    podMethods = getPodMethods();

    get memberNetworks() {
        return this.model?.networks ?? [];
    }
}
