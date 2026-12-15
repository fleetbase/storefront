import Component from '@glimmer/component';
import { inject as service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
import { task } from 'ember-concurrency';

/**
 * `Storefront::Network::StoreDetails` — a member store as its network sees it: this week's orders and
 * revenue in the network, and its orders and customers through the network, in tabs.
 *
 * `@store` the store record, `@network` (defaults to the active network), `@onLoad(member)` with the
 * store's membership once it loads (category, status, this week's numbers), `@onOpenOrders` adds the
 * "Open in network orders" link.
 */
export default class StorefrontNetworkStoreDetailsComponent extends Component {
    @service fetch;
    @service store;
    @service intl;
    @service storefront;
    @service storefrontOrderActions;
    @service notifications;
    @service contextPanel;

    @tracked tab = 'orders';
    @tracked member = null;
    @tracked orders = [];
    @tracked customers = [];

    get network() {
        return this.args.network ?? this.storefront.activeNetwork;
    }

    get currency() {
        return this.args.store?.currency ?? this.network?.currency;
    }

    get tabs() {
        return [
            { id: 'orders', label: this.intl.t('storefront.common.orders'), count: this.orders.meta?.total ?? this.orders.length, isActive: this.tab === 'orders' },
            { id: 'customers', label: this.intl.t('storefront.common.customers'), count: this.customers.meta?.total ?? this.customers.length, isActive: this.tab === 'customers' },
        ];
    }

    @action reload() {
        this.load.perform(this.args.store);
    }

    @task({ restartable: true }) *load(storeRecord) {
        const network = this.network;
        this.member = null;
        this.orders = [];
        this.customers = [];

        if (!network || !storeRecord) {
            return;
        }

        const scope = { storefront: storeRecord.public_id, network: network.public_id };

        try {
            const [overview, ordersResponse, customers] = yield Promise.all([
                this.fetch.get(`networks/${network.id}/overview`, {}, { namespace: 'storefront/int/v1' }),
                this.fetch.get('orders', { ...scope, limit: 25, sort: '-created_at' }, { namespace: 'storefront/int/v1' }),
                this.fetch.get('customers', { ...scope, limit: 25, sort: '-created_at' }, { namespace: 'storefront/int/v1' }),
            ]);

            this.member = (overview?.members ?? []).find((member) => member.public_id === storeRecord.public_id) ?? null;
            this.args.onLoad?.(this.member);

            const orders = this.fetch.normalizeModel(ordersResponse, 'orders');
            orders.meta = ordersResponse?.meta;
            this.orders = orders;
            // The customer model has no order count, so each row keeps the count beside its record.
            const rows = (customers?.customers ?? []).map((customer) => ({ record: this.store.push(this.store.normalize('customer', customer)), orders: customer.orders ?? 0 }));
            rows.meta = customers?.meta ?? {};
            this.customers = rows;
        } catch (error) {
            this.notifications.serverError(error);
        }
    }

    @action selectTab(id) {
        this.tab = id;
    }

    @action viewOrder(order) {
        return this.storefrontOrderActions.viewOrder(order, { onChange: () => this.load.perform(this.args.store) });
    }

    /** Opens the customer's panel here, as the network customers page does. */
    @action viewCustomer(customer) {
        this.contextPanel.focus(customer, 'viewing');
    }
}
