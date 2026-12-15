import Component from '@glimmer/component';
import { inject as service } from '@ember/service';
import { get } from '@ember/object';

/**
 * `Storefront::Network::StoreMapCard` — a store's card in its pin's popover on the network's stores
 * map. `@pin` is `{ store, address, currency }`; `@onOpen(store)` opens its sheet, `@onManage(store)`
 * (when given) switches the console into it.
 */
export default class StorefrontNetworkStoreMapCardComponent extends Component {
    @service intl;

    get store() {
        return this.args.pin?.store;
    }

    /** Its category and where its location is. */
    get subtitle() {
        return [this.store ? get(this.store, 'category.name') : null, this.args.pin?.address].filter(Boolean).join(' · ');
    }

    get hasRevenue() {
        return this.store?.revenue_7d !== undefined && this.store?.revenue_7d !== null;
    }

    get badge() {
        const store = this.store ?? {};

        if (store.isPendingApproval) {
            return { status: 'warning', label: this.intl.t('storefront.networks.index.network.stores.awaiting-approval') };
        }
        if (store.isSuspended) {
            return { status: 'danger', label: this.intl.t('storefront.networks.index.network.stores.suspended') };
        }

        return store.online ? { status: 'online', label: this.intl.t('storefront.common.online') } : { status: 'offline', label: this.intl.t('storefront.common.offline') };
    }
}
