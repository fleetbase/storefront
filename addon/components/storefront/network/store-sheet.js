import Component from '@glimmer/component';
import { inject as service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { action, get } from '@ember/object';
import { getOwner } from '@ember/application';
import { format } from 'date-fns';

/**
 * `Storefront::Network::StoreSheet` — a member store of `@network` (`@store`) as a sheet over the
 * network's stores: who it is, its status in the network, and `Storefront::Network::StoreDetails`.
 * "Manage this store" switches the console into the store when this organisation runs it.
 *
 * `@onClose`, `@onOpenOrders`.
 */
export default class StorefrontNetworkStoreSheetComponent extends Component {
    @service intl;

    /** The store's membership, once the details load it. */
    @tracked member = null;

    get storeRecord() {
        return this.args.store;
    }

    /** Online, offline, suspended or awaiting approval, as the network sees the store. */
    get badge() {
        const status = this.member?.membership_status ?? this.storeRecord?.network_status ?? 'active';

        if (status === 'suspended') {
            return { status: 'danger', label: this.intl.t('storefront.networks.index.network.stores.suspended') };
        }

        if (status === 'pending') {
            return { status: 'warning', label: this.intl.t('storefront.networks.index.network.stores.awaiting-approval') };
        }

        return this.storeRecord?.online ? { status: 'online', label: this.intl.t('storefront.common.online') } : { status: 'offline', label: this.intl.t('storefront.common.offline') };
    }

    /** Its category in the network, when it joined and its currency. */
    get subtitle() {
        const category = this.member
            ? (this.member.category ?? this.intl.t('storefront.networks.overview.no-category'))
            : this.storeRecord
              ? (get(this.storeRecord, 'category.name') ?? null)
              : null;
        const createdAt = this.storeRecord?.created_at;
        const joined = createdAt ? this.intl.t('storefront.networks.store-details.joined', { date: format(new Date(createdAt), 'd MMM yyyy') }) : null;

        return [category, joined, this.storeRecord?.currency].filter(Boolean).join(' · ');
    }

    get application() {
        return getOwner(this).lookup('controller:application');
    }

    /** This organisation's own record of the store, when it runs it, so the console can switch into it. */
    get ownStore() {
        const stores = this.application?.model?.stores;
        const list = stores?.toArray?.() ?? Array.from(stores ?? []);

        return list.find((record) => record.public_id === this.storeRecord?.public_id) ?? null;
    }

    @action setMember(member) {
        this.member = member;
    }

    @action manageStore() {
        if (this.ownStore) {
            return this.application?.switchActiveStore?.(this.ownStore);
        }
    }
}
