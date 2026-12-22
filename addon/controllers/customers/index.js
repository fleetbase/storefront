import { inject as service } from '@ember/service';
import { isBlank } from '@ember/utils';
import BaseController from '@fleetbase/storefront-engine/controllers/base-controller';
import { tracked, cached } from '@glimmer/tracking';
import { timeout, task } from 'ember-concurrency';
import { action } from '@ember/object';

export default class CustomersIndexController extends BaseController {
    /**
     * Inject the `notifications` service
     *
     * @var {Service}
     */
    @service notifications;

    /**
     * Inject the `modals-manager` service
     *
     * @var {Service}
     */
    @service modalsManager;

    /**
     * Inject the `crud` service
     *
     * @var {Service}
     */
    @service crud;

    /**
     * Inject the `fetch` service
     *
     * @var {Service}
     */
    @service fetch;

    /**
     * Inject the `filters` service
     *
     * @var {Service}
     */
    @service filters;

    /**
     * Inject the `intl` service
     *
     * @var {Service}
     */
    @service intl;

    /**
     * Queryable parameters for this controller's model
     *
     * @var {Array}
     */
    queryParams = this.registeredQueryParams('customer', ['page', 'limit', 'sort', 'query', 'public_id', 'internal_id', 'phone', 'email', 'address', 'created_by', 'updated_by', 'status']);

    /**
     * The current page of data being viewed
     *
     * @var {Integer}
     */
    @tracked page = 1;

    /**
     * The maximum number of items to show per page
     *
     * @var {Integer}
     */
    @tracked limit;

    /**
     * The param to sort the data on, the param with prepended `-` is descending
     *
     * @var {String}
     */
    @tracked sort;

    /**
     * The filterable param `public_id`
     *
     * @var {String}
     */
    @tracked public_id;

    /**
     * The filterable param `internal_id`
     *
     * @var {String}
     */
    @tracked internal_id;

    /**
     * The filterable param `email`
     *
     * @var {String}
     */
    @tracked email;

    /**
     * The filterable param `phone`
     *
     * @var {String}
     */
    @tracked phone;

    /**
     * The filterable param `status`
     *
     * @var {Array}
     */
    @tracked status;

    /**
     * All columns applicable for orders
     *
     * @var {Array}
     */
    @tracked columns = [
        {
            id: 'name',
            sticky: true,
            label: this.intl.t('storefront.common.name'),
            valuePath: 'name',
            width: '15%',
            cellComponent: 'table/cell/identity',
            resourceType: 'customer',
            action: this.viewCustomer,
            resizable: true,
            sortable: true,
            filterable: true,
            filterComponent: 'filter/string',
        },
        {
            id: 'public-id',
            label: this.intl.t('storefront.common.id'),
            valuePath: 'public_id',
            cellComponent: 'click-to-copy',
            width: '15%',
            resizable: true,
            sortable: true,
            filterable: true,
            filterComponent: 'filter/string',
        },
        {
            id: 'internal-id',
            label: this.intl.t('storefront.customers.index.internal-id'),
            valuePath: 'internal_id',
            cellComponent: 'click-to-copy',
            width: '15%',
            resizable: true,
            sortable: true,
            filterable: true,
            filterComponent: 'filter/string',
        },
        {
            id: 'email',
            label: this.intl.t('storefront.common.email'),
            valuePath: 'email',
            cellComponent: 'table/cell/base',
            width: '15%',
            resizable: true,
            sortable: true,
            filterable: true,
            filterComponent: 'filter/string',
        },
        {
            id: 'phone',
            label: this.intl.t('storefront.common.phone'),
            valuePath: 'phone',
            cellComponent: 'table/cell/base',
            width: '15%',
            resizable: true,
            sortable: true,
            filterable: true,
            filterComponent: 'filter/string',
        },
        {
            id: 'address',
            label: this.intl.t('storefront.common.address'),
            valuePath: 'address',
            cellComponent: 'table/cell/anchor',
            // action: this.viewVendorPlace,
            width: '30%',
            resizable: true,
            sortable: true,
            filterable: true,
            filterParam: 'address',
            filterComponent: 'filter/string',
        },
        {
            id: 'country',
            label: this.intl.t('storefront.common.country'),
            valuePath: 'country',
            cellComponent: 'table/cell/base',
            cellClassNames: 'uppercase',
            width: '10%',
            resizable: true,
            sortable: true,
            hidden: true,
            filterable: true,
            filterComponent: 'filter/string',
        },
        {
            id: 'created-at',
            label: this.intl.t('storefront.customers.index.create-at'),
            valuePath: 'createdAt',
            sortParam: 'created_at',
            width: '15%',
            resizable: true,
            sortable: true,
            filterable: true,
            filterComponent: 'filter/date',
        },
        {
            id: 'updated-at',
            label: this.intl.t('storefront.customers.index.update-at'),
            valuePath: 'updatedAt',
            sortParam: 'updated_at',
            width: '15%',
            resizable: true,
            sortable: true,
            hidden: true,
            filterable: true,
            filterComponent: 'filter/date',
        },
        {
            id: 'row-actions',
            label: '',
            cellComponent: 'table/cell/dropdown',
            ddButtonText: false,
            ddButtonIcon: 'ellipsis-h',
            ddButtonIconPrefix: 'fas',
            ddMenuLabel: this.intl.t('storefront.customers.index.vendor-action'),
            cellClassNames: 'overflow-visible',
            wrapperClass: 'flex items-center justify-end mx-2',
            sticky: 'right',
            width: 60,
            actions: [
                {
                    id: 'view-customer',
                    label: this.intl.t('storefront.customers.index.view-customer-details'),
                    fn: this.viewCustomer,
                },
                {
                    id: 'edit-customer',
                    label: this.intl.t('storefront.customers.index.edit-customer'),
                    fn: this.editCustomer,
                    permission: 'storefront update customer',
                },
            ],
            sortable: false,
            filterable: false,
            resizable: false,
            searchable: false,
        },
    ];

    @tracked viewMode = 'table';

    get isCards() {
        return this.viewMode === 'cards';
    }

    @action setViewMode(viewMode) {
        this.viewMode = viewMode;
    }

    @action newOrderFor(customer) {
        return this.transitionToRoute('orders.index.new', { queryParams: { for_customer: customer.public_id ?? customer.id } });
    }

    @tracked hiddenColumns = new Set();

    @action setColumns(columns) {
        this.hiddenColumns = new Set(columns.filter((column) => column.hidden).map((column) => column.id));
    }

    @cached get registeredColumns() {
        const hidden = this.hiddenColumns;

        return this.mergeRegisteredColumns(
            'customer',
            this.columns.map((column) => ({ ...column, hidden: hidden.has(column.id) || Boolean(column.hidden) }))
        );
    }

    get registeredActionButtons() {
        return this.registeredTableActions('customer');
    }

    /** The table or the card grid: the page's view switch (Layout::Resource::LayoutSwitch). */
    get actionButtons() {
        return [
            {
                id: 'layout',
                layoutSwitch: true,
                selected: this.viewMode,
                icon: 'display',
                helpText: this.intl.t('storefront.common.view'),
                items: [
                    { id: 'table', label: this.intl.t('storefront.customers.index.view-table'), viewLabel: 'Table', icon: 'list', onClick: () => this.setViewMode('table') },
                    { id: 'cards', label: this.intl.t('storefront.customers.index.view-cards'), viewLabel: 'Cards', icon: 'th-large', onClick: () => this.setViewMode('cards') },
                ],
            },
        ];
    }

    @action handleSort(sortString) {
        this.sort = sortString;
        this.page = 1;
    }

    @action viewCustomer(customer) {
        return this.transitionToRoute('customers.index.view', customer, { queryParams: { editing: false } });
    }

    /** Opens the customer's panel on its details form. */
    @action editCustomer(customer) {
        return this.transitionToRoute('customers.index.view', customer, { queryParams: { editing: true } });
    }

    /**
     * The search task.
     *
     * @void
     */
    @task({ restartable: true }) *search({ target: { value } }) {
        // if no query don't search
        if (isBlank(value)) {
            this.query = null;
            return;
        }

        // timeout for typing
        yield timeout(250);

        // reset page for results
        if (this.page > 1) {
            this.page = 1;
        }

        // update the query param
        this.query = value;
    }
}
