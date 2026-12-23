import FoodTrucksIndexController from '@fleetbase/storefront-engine/controllers/food-trucks/index';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';

/**
 * Trucks in the network context: the member stores' trucks plus the trucks the network runs
 * itself. A new truck here is owned by the network.
 */
export default class NetworksIndexNetworkTrucksController extends FoodTrucksIndexController {
    queryParams = [{ query: 't_query' }];
    @tracked network;

    get subtitleKey() {
        return 'storefront.trucks.network.subtitle';
    }

    get emptyStateKey() {
        return 'storefront.networks.index.network.trucks.empty-state';
    }

    /** The network's trucks are run by the network and by its stores: the list and the grid group them by who. */
    get groupsByOwner() {
        return true;
    }

    /** The store's columns with who runs each truck after the vehicle. */
    get columns() {
        const columns = super.columns;
        const owner = {
            id: 'owner',
            label: this.intl.t('storefront.trucks.index.owner'),
            valuePath: 'ownerName',
            width: '14%',
            resizable: true,
        };

        return [columns[0], owner, ...columns.slice(1)];
    }

    get newTruckAttributes() {
        return { network_uuid: this.network?.id, status: 'active' };
    }

    @action viewOrder(order) {
        return this.hostRouter.transitionTo('console.storefront.networks.index.network.orders', this.network.public_id, { queryParams: { o_query: order.public_id } });
    }
}
