import Controller from '@ember/controller';
import { inject as service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
import { getOwner } from '@ember/application';

/**
 * A member store seen from its network: who it is, how it is doing in the network this week,
 * and its orders and customers through the network (`Storefront::Network::StoreDetails`).
 */
export default class NetworksIndexNetworkStoreController extends Controller {
    @service intl;
    @service hostRouter;
    @service storefront;

    /** The store's membership (category, status, this week's numbers), once `StoreDetails` loads it. */
    @tracked member = null;

    get network() {
        return this.storefront.activeNetwork;
    }

    /** Category in the network · currency · id. */
    get subtitle() {
        // The category comes with the membership, so it waits for the load rather than reading "No category".
        const category = this.member ? (this.member.category ?? this.intl.t('storefront.networks.overview.no-category')) : null;

        return [category, this.model?.currency, this.model?.public_id].filter(Boolean).join(' · ');
    }

    get currency() {
        return this.model?.currency ?? this.network?.currency;
    }

    /** The membership as the network sees it: category, status and this week's numbers. */
    get badge() {
        const status = this.member?.membership_status ?? 'active';

        if (status === 'suspended') {
            return { status: 'danger', label: this.intl.t('storefront.networks.index.network.stores.suspended') };
        }

        if (status === 'pending') {
            return { status: 'warning', label: this.intl.t('storefront.networks.index.network.stores.awaiting-approval') };
        }

        return this.model?.online ? { status: 'online', label: this.intl.t('storefront.common.online') } : { status: 'offline', label: this.intl.t('storefront.common.offline') };
    }

    get application() {
        return getOwner(this).lookup('controller:application');
    }

    /** This organisation's own record of the store, when it runs it, so the console can switch into it. */
    get ownStore() {
        const stores = this.application?.model?.stores;
        const list = stores?.toArray?.() ?? Array.from(stores ?? []);

        return list.find((record) => record.public_id === this.model?.public_id) ?? null;
    }

    @action setMember(member) {
        this.member = member;
    }

    @action openOrders() {
        return this.hostRouter.transitionTo('console.storefront.networks.index.network.orders', this.network.public_id);
    }

    @action backToStores() {
        return this.hostRouter.transitionTo('console.storefront.networks.index.network.stores', this.network.public_id);
    }

    /** Switches the console into this store's own context. */
    @action manageStore() {
        if (this.ownStore) {
            return this.application?.switchActiveStore?.(this.ownStore);
        }
    }
}
