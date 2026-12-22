import BaseController from '@fleetbase/storefront-engine/controllers/base-controller';
import { relationValue } from '@fleetbase/ember-ui/utils/resource-registry';
import { buildIdentityStub } from '@fleetbase/fleetops-data/utils/identity-stub';
import { inject as service } from '@ember/service';
import { tracked, cached } from '@glimmer/tracking';
import { isBlank } from '@ember/utils';
import { timeout, task } from 'ember-concurrency';
import { action, get } from '@ember/object';
import { groupOrdersByCheckout, groupKeyOf, STATUS_TABS } from '../../../../utils/order-groups';

/**
 * Everything placed through the network, grouped by checkout: a multi-store purchase is one
 * row that expands into the order each store fulfils.
 */
export default class NetworksIndexNetworkOrdersController extends BaseController {
    @service store;
    @service notifications;
    @service intl;
    @service modalsManager;
    @service crud;
    @service fetch;
    @service filters;
    @service hostRouter;
    @service storefrontOrderActions;

    queryParams = this.registeredQueryParams('network-order', [
        { page: 'o_page' },
        { limit: 'o_limit' },
        { sort: 'o_sort' },
        { query: 'o_query' },
        { status: 'o_status' },
        { view: 'o_view' },
    ]);

    @tracked page = 1;
    @tracked limit;
    @tracked query;
    @tracked sort = '-created_at';
    @tracked status;
    @tracked view = 'grouped';
    @tracked network;
    @tracked stores = [];
    @tracked table;

    get isGrouped() {
        return this.view !== 'flat';
    }

    get activeStatusTab() {
        const current = String(this.status ?? '')
            .split(',')
            .filter(Boolean)
            .sort()
            .join(',');

        return STATUS_TABS.find((tab) => tab.statuses.slice().sort().join(',') === current)?.id ?? 'custom';
    }

    get statusTabs() {
        return STATUS_TABS.map((tab) => ({
            ...tab,
            label: this.intl.t(`storefront.networks.orders.tabs.${tab.id}`),
            isActive: tab.id === this.activeStatusTab,
        }));
    }

    /** The network's stores by id, plus the network itself for orders placed against it directly. */
    get storesById() {
        const initial = this.network ? { [this.network.public_id]: this.network, [this.network.id]: this.network } : {};

        return this.stores.reduce((map, store) => {
            map[store.public_id] = store;
            map[store.id] = store;
            return map;
        }, initial);
    }

    /**
     * Rows for the table: checkout groups in grouped view, orders otherwise.
     */
    @tracked expandedGroups = new Set();
    @tracked hiddenColumns = new Set();
    @tracked storeFilter = null;
    @tracked fulfillmentFilter = null;

    /**
     * Grouped view: a checkout group row, followed by its orders when expanded. The child
     * rows carry the same columns so the cells line up under the group.
     */
    get rows() {
        const orders = this.model?.toArray?.() ?? Array.from(this.model ?? []);
        const filtered = orders.filter((order) => {
            if (this.storeFilter && (get(order, 'meta.storefront_id') ?? order.store_id) !== this.storeFilter) {
                return false;
            }

            if (this.fulfillmentFilter === 'pickup' && !get(order, 'meta.is_pickup')) {
                return false;
            }

            if (this.fulfillmentFilter === 'delivery' && get(order, 'meta.is_pickup')) {
                return false;
            }

            return true;
        });

        if (!this.isGrouped) {
            return filtered;
        }

        return groupOrdersByCheckout(filtered).flatMap((row) => {
            if (!row.isGroup) {
                return [row];
            }

            const expanded = this.expandedGroups.has(row.id);
            row.expanded = expanded;

            return expanded ? [row, ...row.orders] : [row];
        });
    }

    /**
     * An order sits under its checkout only while grouped and expanded. Read from tracked state
     * at render, so switching to Flat redraws the row without the branch.
     */
    isChildRow = (row) => Boolean(row && !row.isGroup && this.isGrouped && this.expandedGroups.has(groupKeyOf(row)));

    @action toggleGroup(group) {
        const next = new Set(this.expandedGroups);

        if (next.has(group.id)) {
            next.delete(group.id);
        } else {
            next.add(group.id);
        }

        this.expandedGroups = next;
    }

    get hasActiveFilters() {
        return Boolean(this.storeFilter || this.fulfillmentFilter || this.activeStatusTab !== 'all');
    }

    @action setStoreFilter(storeId) {
        this.storeFilter = storeId || null;
    }

    @action setFulfillmentFilter(value) {
        this.fulfillmentFilter = value || null;
    }

    @action clearFilters() {
        this.storeFilter = null;
        this.fulfillmentFilter = null;
        this.selectStatusTab(this.statusTabs[0]);
    }

    @action setColumns(columns) {
        this.hiddenColumns = new Set(columns.filter((column) => column.hidden).map((column) => column.id));
    }

    @cached get columns() {
        const hidden = this.hiddenColumns;

        return this.columnDefinitions.map((column) => ({ ...column, hidden: hidden.has(column.id) }));
    }

    get columnDefinitions() {
        return [
            {
                id: 'reference',
                label: this.intl.t('storefront.networks.orders.columns.reference'),
                valuePath: 'public_id',
                cellComponent: 'storefront/network/orders/cell/reference',
                onView: this.viewOrder,
                onToggle: this.toggleGroup,
                isChild: this.isChildRow,
                width: '175px',
                resizable: true,
                sortable: false,
                sticky: true,
            },
            {
                id: 'customer',
                label: this.intl.t('storefront.orders.index.customer'),
                valuePath: 'customer.name',
                cellComponent: 'table/cell/identity',
                resourceType: 'customer',
                resourcePath: (row) => relationValue(row, 'customer') ?? buildIdentityStub(row, { type: row.customer_type ?? 'customer', nameKey: 'customer_name' }),
                action: this.viewCustomer,
                emptyText: this.intl.t('storefront.networks.orders.no-customer'),
                width: '140px',
                resizable: true,
            },
            {
                id: 'stores',
                label: this.intl.t('storefront.networks.index.network.stores.store'),
                cellComponent: 'storefront/network/orders/cell/stores',
                storesById: this.storesById,
                width: '160px',
                resizable: true,
            },
            {
                id: 'fulfillment',
                label: this.intl.t('storefront.networks.orders.columns.fulfillment'),
                cellComponent: 'storefront/network/orders/cell/fulfillment',
                width: '90px',
            },
            {
                id: 'total',
                label: this.intl.t('storefront.networks.orders.columns.total'),
                cellComponent: 'storefront/network/orders/cell/total',
                width: '115px',
                resizable: true,
            },
            {
                id: 'driver',
                label: this.intl.t('storefront.orders.index.driver-assigned'),
                cellComponent: 'storefront/network/orders/cell/driver',
                onAssign: this.assignDriver,
                width: '135px',
                resizable: true,
            },
            {
                id: 'status',
                label: this.intl.t('storefront.common.status'),
                cellComponent: 'storefront/network/orders/cell/status',
                width: '120px',
                resizable: true,
            },
            {
                id: 'placed',
                label: this.intl.t('storefront.networks.orders.columns.placed'),
                cellComponent: 'storefront/network/orders/cell/placed',
                width: '70px',
            },
            {
                id: 'row-actions',
                label: '',
                cellComponent: 'storefront/network/orders/cell/actions',
                onView: this.viewOrder,
                onCancel: this.cancelOrder,
                onDelete: this.deleteOrder,
                onChange: this.refresh,
                cellClassNames: 'overflow-visible',
                wrapperClass: 'flex items-center justify-end',
                width: '160px',
                sortable: false,
                filterable: false,
                sticky: 'right',
                resizable: false,
                searchable: false,
            },
        ];
    }

    /**
     * The search task.
     *
     * @void
     */
    @task({ restartable: true }) *search({ target: { value } }) {
        if (isBlank(value)) {
            this.query = null;
            return;
        }

        yield timeout(250);

        if (this.page > 1) {
            this.page = 1;
        }

        this.query = value;
    }

    @action selectStatusTab(tab) {
        this.status = tab.statuses?.length ? tab.statuses.join(',') : null;
        this.page = 1;
    }

    @action setView(view) {
        this.view = view;
    }

    @action refresh() {
        return this.hostRouter.refresh();
    }

    /**
     * Opens the storefront customer behind an order. A stub that only carries
     * the customer's name has no page to open.
     * @param {Object} customer
     */
    @action viewCustomer(customer) {
        if (!customer?.public_id) {
            return;
        }

        return this.transitionToRoute('customers.index.view', customer.public_id);
    }

    /**
     * Opens the order's panel at its own URL over the list, so it can be reloaded and shared.
     * The list's record goes along, as the store's Orders list does: the panel route then skips
     * loading and fills in the details in place. An id alone would load the order first, behind
     * the list's loading skeleton.
     */
    @action viewOrder(order) {
        const model = order?.constructor?.modelName ? order : order?.public_id;
        return this.hostRouter.transitionTo('console.storefront.networks.index.network.orders.view', this.network.public_id, model);
    }

    @action assignDriver(order) {
        return this.storefrontOrderActions.assignDriver(order, this.refresh);
    }

    @action cancelOrder(order) {
        return this.storefrontOrderActions.cancelOrder(order, this.refresh);
    }

    @action deleteOrder(order) {
        return this.crud.delete(order, {
            onSuccess: () => this.refresh(),
        });
    }

    /**
     * The columns with what extensions registered under `storefront:network-order:table` merged in.
     *
     * @var {Array}
     */
    @cached get registeredColumns() {
        return this.mergeRegisteredColumns('network-order', this.columns);
    }

    /**
     * Toolbar buttons extensions registered under `storefront:network-order:table:actions`.
     *
     * @var {Array}
     */
    get registeredActionButtons() {
        return this.registeredTableActions('network-order');
    }

    /** Grouped by checkout or one row per order (the page's view switch), and a new order. */
    get actionButtons() {
        return [
            {
                id: 'view',
                layoutSwitch: true,
                selected: this.isGrouped ? 'grouped' : 'flat',
                icon: 'layer-group',
                helpText: this.intl.t('storefront.common.view'),
                items: [
                    { id: 'grouped', label: this.intl.t('storefront.networks.orders.group-by-checkout'), viewLabel: 'Grouped', icon: 'layer-group', onClick: () => this.setView('grouped') },
                    { id: 'flat', label: this.intl.t('storefront.networks.orders.flat'), viewLabel: 'Flat', icon: 'list', onClick: () => this.setView('flat') },
                ],
            },
            {
                id: 'new-order',
                type: 'primary',
                icon: 'plus',
                text: this.intl.t('storefront.orders.create.title'),
                permission: 'storefront create order',
                onClick: this.createOrder,
            },
        ];
    }

    @action createOrder() {
        return this.hostRouter.transitionTo('console.storefront.networks.index.network.orders.new', this.network.public_id);
    }
}
