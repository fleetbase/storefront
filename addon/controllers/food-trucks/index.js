import BaseController from '@fleetbase/storefront-engine/controllers/base-controller';
import { tracked, cached } from '@glimmer/tracking';
import { inject as service } from '@ember/service';
import { action, get } from '@ember/object';
import { truckLatLng } from '@fleetbase/storefront-engine/components/storefront/truck/map';
import { isBlank } from '@ember/utils';
import { task, timeout } from 'ember-concurrency';
import truckPresence from '@fleetbase/storefront-engine/utils/truck-presence';

export default class FoodTrucksIndexController extends BaseController {
    @service store;
    @service intl;
    @service storefront;
    @service modalsManager;
    @service notifications;
    @service crud;
    @service hostRouter;
    @service appCache;
    @service shell;
    queryParams = ['query'];

    @tracked query;

    /**
     * Debounced search; updates the `query` param the route refreshes on.
     */
    @task({ restartable: true }) *search({ target: { value } }) {
        if (isBlank(value)) {
            this.query = null;
            return;
        }

        yield timeout(250);
        this.query = value;
    }
    @tracked statusOptions = ['active', 'inactive'];
    @tracked statusTab = 'all';
    @tracked activeTruck = null;
    @tracked panelTab = 'details';
    @tracked catalogs = [];

    get trucks() {
        return this.model?.toArray?.() ?? Array.from(this.model ?? []);
    }

    /** A truck takes orders while its status is active; whether its vehicle reports online has no say. */
    isActive(truck) {
        return get(truck, 'status') === 'active';
    }

    get activeStatusLabel() {
        return this.statusTabs.find((tab) => tab.isActive)?.label ?? '';
    }

    get statusTabs() {
        const trucks = this.trucks;
        const active = trucks.filter((truck) => this.isActive(truck));

        return [
            { id: 'all', label: this.intl.t('storefront.common.all'), count: trucks.length },
            { id: 'active', label: this.intl.t('storefront.trucks.index.active'), count: active.length },
            { id: 'inactive', label: this.intl.t('storefront.trucks.index.inactive'), count: trucks.length - active.length },
        ].map((tab) => ({ ...tab, isActive: tab.id === this.statusTab }));
    }

    get visibleTrucks() {
        const trucks = this.trucks;

        switch (this.statusTab) {
            case 'active':
                return trucks.filter((truck) => this.isActive(truck));
            case 'inactive':
                return trucks.filter((truck) => !this.isActive(truck));
            default:
                return trucks;
        }
    }

    /**
     * Attributes a new truck starts with; the network trucks page overrides the owner.
     */
    get newTruckAttributes() {
        return { store_uuid: this.storefront.activeStore?.id, status: 'active' };
    }

    /** `table`, `grid` or `map`: the page's view, kept across visits. */
    @tracked view = this.appCache.get('storefront:trucks:view', 'table');

    get isMapView() {
        return this.view === 'map';
    }

    /** The map view on the canvas: the trucks go on the backdrop map and the page floats a panel over it. */
    get isCanvasMap() {
        return this.isMapView && Boolean(this.shell?.isCanvas);
    }

    /** Under the page title; the network's trucks page says whose trucks they are. */
    get subtitleKey() {
        return 'storefront.trucks.index.subtitle';
    }

    get emptyStateKey() {
        return 'storefront.trucks.index.empty-state';
    }

    get isGridView() {
        return this.view === 'grid';
    }

    /** The views on the page's switch: the map first, as Fleet-Ops' orders. */
    get views() {
        return [
            { id: 'map', label: this.intl.t('storefront.trucks.index.map'), icon: 'map' },
            { id: 'table', label: this.intl.t('storefront.trucks.index.table'), icon: 'table-list', count: this.visibleTrucks.length },
            { id: 'grid', label: this.intl.t('storefront.trucks.index.grid'), icon: 'table-cells-large' },
        ];
    }

    /** Trucks whose vehicle reported a position, for the map view. */
    get mappableTrucks() {
        return this.visibleTrucks.filter((truck) => truckLatLng(truck));
    }

    /** The network's trucks page groups its trucks by who runs them (the map's list and the grid's board). */
    get groupsByOwner() {
        return false;
    }

    /**
     * The visible trucks by who runs them (the network first, then each store), each group with
     * how many of its trucks serve now and their orders today.
     */
    get ownerGroups() {
        const groups = new Map();

        for (const truck of this.visibleTrucks) {
            const isNetwork = Boolean(get(truck, 'network_uuid'));
            const key = isNetwork ? `network:${get(truck, 'network_uuid')}` : `store:${get(truck, 'store_uuid') ?? get(truck, 'store_summary.uuid') ?? ''}`;

            if (!groups.has(key)) {
                groups.set(key, { key, name: get(truck, 'ownerName') ?? this.intl.t('storefront.trucks.index.no-owner'), isNetwork, trucks: [], serving: 0, ordersToday: 0 });
            }

            const group = groups.get(key);
            group.trucks.push(truck);
            group.ordersToday += Number(get(truck, 'today.orders') ?? 0);
            if (truckPresence(truck).status === 'online') {
                group.serving++;
            }
        }

        return [...groups.values()].sort((a, b) => Number(b.isNetwork) - Number(a.isNetwork) || String(a.name).localeCompare(String(b.name)));
    }

    @action setupTable(table) {
        this.table = table;
    }

    @action setView(view) {
        this.view = view;
        this.appCache.set('storefront:trucks:view', view);
    }

    @action toggleMapView() {
        this.setView(this.isMapView ? 'table' : 'map');
    }

    @tracked table;

    get columns() {
        return [
            {
                id: 'vehicle',
                label: this.intl.t('storefront.trucks.panel.vehicle'),
                valuePath: 'vehicle.display_name',
                width: '24%',
                cellComponent: 'storefront/truck/vehicle-cell',
                action: this.editFoodTruck,
                resizable: true,
            },
            {
                id: 'presence',
                label: this.intl.t('storefront.trucks.index.presence'),
                valuePath: 'status',
                width: '20%',
                cellComponent: 'storefront/truck/presence-cell',
                resizable: true,
            },
            {
                id: 'driver',
                label: this.intl.t('storefront.trucks.index.driver'),
                valuePath: 'vehicle.driver_name',
                width: '14%',
                resizable: true,
            },
            {
                id: 'service-area',
                label: this.intl.t('storefront.trucks.panel.service-area'),
                valuePath: 'service_area.name',
                width: '14%',
                resizable: true,
            },
            {
                id: 'zone',
                label: this.intl.t('storefront.trucks.panel.zone'),
                valuePath: 'zone.name',
                width: '12%',
                resizable: true,
            },
            {
                id: 'orders-today',
                label: this.intl.t('storefront.trucks.index.orders-today'),
                valuePath: 'today.orders',
                width: '10%',
                resizable: true,
            },
            {
                id: 'row-actions',
                label: '',
                cellComponent: 'table/cell/dropdown',
                ddButtonText: false,
                ddButtonIcon: 'ellipsis-h',
                ddButtonIconPrefix: 'fas',
                ddMenuLabel: this.intl.t('storefront.common.more'),
                cellClassNames: 'overflow-visible',
                wrapperClass: 'flex items-center justify-end mx-2',
                sticky: 'right',
                width: 60,
                actions: [
                    { id: 'edit-truck', label: this.intl.t('storefront.common.edit'), fn: this.editFoodTruck, permission: 'storefront update food-truck' },
                    { id: 'assign-catalogs', label: this.intl.t('storefront.trucks.card.assign-catalogs'), fn: this.assignCatalogs, permission: 'storefront update food-truck' },
                    { id: 'open-vehicle', label: this.intl.t('storefront.trucks.panel.open-vehicle'), fn: this.openVehicle },
                    { separator: true },
                    {
                        id: 'delete-truck',
                        label: this.intl.t('storefront.trucks.panel.delete-truck'),
                        fn: this.deleteFoodTruck,
                        class: 'text-red-700 hover:text-red-800',
                        permission: 'storefront delete food-truck',
                    },
                ],
            },
        ];
    }

    get isTableView() {
        return !this.isMapView && !this.isGridView;
    }

    /** The table view's header: the map, table and grid views (the page's view switch) and a new truck. */
    get actionButtons() {
        return [
            {
                id: 'view',
                layoutSwitch: true,
                selected: this.view,
                icon: 'display',
                helpText: this.intl.t('storefront.trucks.index.view'),
                items: this.views.map((view) => ({ id: view.id, label: view.label, viewLabel: view.label, icon: view.icon, onClick: () => this.setView(view.id) })),
            },
            {
                id: 'new-truck',
                type: 'primary',
                icon: 'plus',
                text: this.intl.t('storefront.trucks.index.new-truck'),
                permission: 'storefront create food-truck',
                onClick: this.createFoodTruck,
            },
        ];
    }

    /** The columns with what extensions registered under `storefront:food-truck:table` merged in. */
    @cached get registeredColumns() {
        return this.mergeRegisteredColumns('food-truck', this.columns);
    }

    @action openVehicle(truck) {
        const vehicleId = get(truck, 'vehicle.public_id');

        return vehicleId ? this.hostRouter.transitionTo('console.fleet-ops.management.vehicles.index.details', vehicleId) : null;
    }

    /** An order from the truck panel opens on this context's orders page. */
    @action viewOrder(order) {
        return this.hostRouter.transitionTo('console.storefront.orders.index', { queryParams: { query: order.public_id } });
    }

    @action selectStatusTab(tab) {
        this.statusTab = tab.id ?? tab;
    }

    @action openTruck(truck, tab = 'details') {
        this.panelTab = typeof tab === 'string' ? tab : 'details';
        this.activeTruck = truck;
    }

    @action closeTruckPanel() {
        this.activeTruck = null;
    }

    @action onTruckSaved() {
        return this.hostRouter.refresh();
    }

    @action createFoodTruck() {
        const foodTruck = this.store.createRecord('food-truck', this.newTruckAttributes);

        return this.openTruck(foodTruck, 'details');
    }

    @action editFoodTruck(foodTruck) {
        return this.openTruck(foodTruck, 'details');
    }

    @action assignCatalogs(foodTruck) {
        return this.openTruck(foodTruck, 'catalogs');
    }

    @action deleteFoodTruck(foodTruck) {
        this.crud.delete(foodTruck, {
            onSuccess: () => {
                return this.hostRouter.refresh();
            },
        });
    }
}
