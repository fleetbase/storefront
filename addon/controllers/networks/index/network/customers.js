import { action } from '@ember/object';
import { inject as service } from '@ember/service';
import { tracked, cached } from '@glimmer/tracking';
import CustomersIndexController from '../../../customers';

/**
 * This controller handles the logic for managing network customers.
 */
export default class NetworksIndexNetworkCustomersController extends CustomersIndexController {
    @service contextPanel;

    @tracked columns = [
        {
            id: 'name',
            label: this.intl.t('storefront.common.name'),
            valuePath: 'name',
            width: '25%',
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
            id: 'email',
            label: this.intl.t('storefront.common.email'),
            valuePath: 'email',
            cellComponent: 'table/cell/base',
            width: '20%',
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
            width: '16%',
            resizable: true,
            sortable: true,
            filterable: true,
            filterComponent: 'filter/string',
        },
        {
            id: 'created-at',
            label: this.intl.t('storefront.customers.index.create-at'),
            valuePath: 'createdAt',
            sortParam: 'created_at',
            width: '20%',
            resizable: true,
            sortable: true,
            filterable: true,
            filterComponent: 'filter/date',
        },
    ];

    @action viewCustomer(customer) {
        this.contextPanel.focus(customer, 'viewing');
    }

    /**
     * The columns with what extensions registered under `storefront:network-customer:table` merged in.
     *
     * @var {Array}
     */
    @cached get registeredColumns() {
        return this.mergeRegisteredColumns('network-customer', this.columns);
    }

    /**
     * Toolbar buttons extensions registered under `storefront:network-customer:table:actions`.
     *
     * @var {Array}
     */
    get registeredActionButtons() {
        return this.registeredTableActions('network-customer');
    }

    /** A network's customers have no card grid. */
    get actionButtons() {
        return [];
    }
}
