import Component from '@glimmer/component';
import { tracked } from '@glimmer/tracking';
import { inject as service } from '@ember/service';
import { action, get } from '@ember/object';
import { task } from 'ember-concurrency';
import { resolveResourceImage, getPlaceholderImage } from '@fleetbase/fleetops-data/utils/placeholder-images';
import truckPresence from '../../../utils/truck-presence';

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

function toMinutes(value) {
    const [hours, minutes] = String(value ?? '')
        .split(':')
        .map((part) => parseInt(part, 10));

    return Number.isFinite(hours) ? hours * 60 + (Number.isFinite(minutes) ? minutes : 0) : null;
}

/**
 * Whether a catalog is being served right now by its hours; a catalog without hours is always on.
 */
export function catalogServingNow(catalog, now = new Date()) {
    const hours = catalog?.hours?.toArray?.() ?? Array.from(catalog?.hours ?? []);

    if (!hours.length) {
        return true;
    }

    const today = DAYS[now.getDay()];
    const minutes = now.getHours() * 60 + now.getMinutes();

    return hours.some((hour) => {
        const day = String(hour.day_of_week ?? '').toLowerCase();

        if (!day.startsWith(today.slice(0, 3))) {
            return false;
        }

        const start = toMinutes(hour.start);
        const end = toMinutes(hour.end);

        return (start === null || minutes >= start) && (end === null || minutes <= end);
    });
}

/**
 * The truck panel: vehicle and crew, where it serves, its status, and the catalogs it sells
 * from. Replaces the create/edit and assign-catalogs modals.
 */
export default class StorefrontTruckPanelComponent extends Component {
    @service intl;
    @service notifications;
    @service hostRouter;
    @service store;
    @tracked tab = this.args.tab ?? 'details';
    @tracked revision = 0;
    @tracked orders = [];

    statusOptions = ['active', 'inactive'];

    get truck() {
        return this.args.truck;
    }

    get catalogs() {
        return this.args.catalogs ?? [];
    }

    get assignedIds() {
        this.revision;

        return new Set((this.truck?.catalogs?.toArray?.() ?? Array.from(this.truck?.catalogs ?? [])).map((catalog) => catalog.id));
    }

    get catalogRows() {
        const assigned = this.assignedIds;
        const now = new Date();

        return this.catalogs.map((catalog) => {
            const isAssigned = assigned.has(catalog.id);
            const servingNow = catalogServingNow(catalog, now);
            const hours = catalog.hours?.toArray?.() ?? Array.from(catalog.hours ?? []);

            return {
                catalog,
                isAssigned,
                servingNow: isAssigned && servingNow && catalog.status === 'published',
                hoursSummary: hours.length ? `${hours[0].start ?? ''}${hours[0].end ? ` – ${hours[0].end}` : ''}` : this.intl.t('storefront.catalogs.editor.no-hours'),
                productsCount: catalog.productsCount ?? 0,
                ownerName: catalog.store?.name ?? null,
            };
        });
    }

    get assignedCount() {
        return this.assignedIds.size;
    }

    get servingNowCount() {
        return this.catalogRows.filter((row) => row.servingNow).length;
    }

    get tabs() {
        return [
            { id: 'details', label: this.intl.t('storefront.trucks.panel.tabs.details') },
            { id: 'catalogs', label: this.intl.t('storefront.trucks.panel.tabs.catalogs'), count: this.assignedCount },
            { id: 'orders', label: this.intl.t('storefront.trucks.panel.tabs.orders') },
            { id: 'location', label: this.intl.t('storefront.trucks.panel.tabs.location') },
        ].map((tab) => ({ ...tab, isActive: tab.id === this.tab }));
    }

    get photoUrl() {
        return resolveResourceImage(get(this.truck, 'vehicle.photo_url'), 'vehicle');
    }

    get placeholder() {
        return getPlaceholderImage('vehicle');
    }

    /** Whether the truck takes orders: its status alone, whatever its vehicle reports. */
    get isActive() {
        return get(this.truck, 'status') === 'active';
    }

    /** The header's second line: the vehicle's make and model, its plate, and who runs the truck (its presence is a badge beside the title). */
    get subtitle() {
        if (this.truck?.isNew) {
            return this.intl.t('storefront.trucks.panel.new-subtitle');
        }

        const model = [get(this.truck, 'vehicle.make'), get(this.truck, 'vehicle.model')].filter(Boolean).join(' ');
        const plate = get(this.truck, 'vehicle.plate_number');
        const parts = [model, plate !== this.title ? plate : null];

        if (this.truck?.ownerName) {
            parts.push(this.intl.t('storefront.trucks.card.owned-by', { name: this.truck.ownerName }));
        }

        const subtitle = parts.filter(Boolean).join(' · ');

        return subtitle || this.truck?.public_id;
    }

    /** What the truck sells now (serving, active with nothing to sell, inactive), with what to do about a warning. */
    get presence() {
        const presence = truckPresence(this.truck);
        const hints = {
            'storefront.trucks.card.no-catalog': 'storefront.trucks.panel.hint-no-catalog',
            'storefront.trucks.card.no-catalog-in-hours': 'storefront.trucks.panel.hint-no-catalog-in-hours',
        };

        return { ...presence, hintKey: hints[presence.labelKey] ?? null };
    }

    /** The driver Fleet-Ops has on the vehicle, and whether the vehicle reports online. */
    get driver() {
        const name = get(this.truck, 'vehicle.driver_name') ?? get(this.truck, 'vehicle.driver.name') ?? null;
        const initials = name
            ? name
                  .split(/\s+/)
                  .filter(Boolean)
                  .slice(0, 2)
                  .map((part) => part[0].toUpperCase())
                  .join('')
            : '';

        return { name, initials, isOnline: Boolean(get(this.truck, 'vehicle.online')) };
    }

    /** Today's numbers as the API reports them for the truck. */
    get today() {
        const today = get(this.truck, 'today') ?? {};
        const avgPrep = today.avg_prep_minutes;

        return {
            orders: Number(today.orders ?? 0),
            revenue: Number(today.revenue ?? 0),
            currency: today.currency ?? get(this.truck, 'store_summary.currency') ?? 'USD',
            avgPrep,
            hasPrep: Number.isFinite(Number(avgPrep)) && avgPrep !== null,
        };
    }

    /** Orders fulfilled from this truck, newest first; loaded when the tab opens. */
    @task *loadOrders() {
        if (!this.truck?.public_id) {
            this.orders = [];
            return;
        }

        try {
            const orders = yield this.store.query('order', { food_truck: this.truck.public_id, sort: '-created_at', limit: 15 });
            this.orders = orders?.toArray?.() ?? Array.from(orders ?? []);
        } catch (error) {
            this.orders = [];
            this.notifications.serverError(error);
        }
    }

    @action viewOrder(order) {
        return this.args.onViewOrder?.(order);
    }

    get isDirty() {
        this.revision;

        return Boolean(this.truck?.isNew || this.truck?.hasDirtyAttributes || this.catalogsChanged);
    }

    get catalogsChanged() {
        const current = [...this.assignedIds].sort().join(',');

        return current !== (this.initialCatalogIds ?? '');
    }

    initialCatalogIds = null;

    constructor() {
        super(...arguments);
        this.initialCatalogIds = [...this.assignedIds].sort().join(',');
    }

    get title() {
        if (this.truck?.isNew) {
            return this.intl.t('storefront.trucks.panel.new-truck');
        }

        // `vehicle` is a belongsTo proxy until it resolves; read through `get`.
        return get(this.truck, 'vehicle.display_name') ?? get(this.truck, 'vehicle.plate_number') ?? this.truck?.public_id ?? this.intl.t('storefront.common.food-trucks');
    }

    /**
     * The vehicle's last known position from Fleet-Ops; a belongsTo proxy until it resolves.
     */
    get position() {
        const vehicle = get(this.truck, 'vehicle');
        const latitude = get(vehicle, 'latitude');
        const longitude = get(vehicle, 'longitude');
        const hasPosition = Number.isFinite(Number(latitude)) && Number.isFinite(Number(longitude)) && !(Number(latitude) === 0 && Number(longitude) === 0);

        return {
            hasVehicle: Boolean(get(vehicle, 'id')),
            hasPosition,
            latitude,
            longitude,
            updatedAgo: get(vehicle, 'updatedAgo'),
            place: get(vehicle, 'location_name') ?? get(vehicle, 'address') ?? null,
            serviceArea: get(this.truck, 'service_area.name'),
            zone: get(this.truck, 'zone.name'),
        };
    }

    @action openVehicle() {
        const vehicleId = get(this.truck, 'vehicle.public_id');

        return vehicleId ? this.hostRouter.transitionTo('console.fleet-ops.management.vehicles.index.details', vehicleId) : null;
    }

    @action openMap() {
        return this.hostRouter.transitionTo('console.fleet-ops.operations.orders.index');
    }

    @action selectTab(tab) {
        this.tab = tab.id ?? tab;

        if (this.tab === 'orders' && !this.loadOrders.isRunning) {
            this.loadOrders.perform();
        }
    }

    @action setVehicle(vehicle) {
        this.truck.set('vehicle', vehicle);
        this.truck.set('vehicle_uuid', vehicle?.id ?? null);
        this.revision++;
    }

    @action setServiceArea(serviceArea) {
        this.truck.set('service_area', serviceArea);
        this.truck.set('zone', null);
        this.revision++;
    }

    @action setZone(zone) {
        this.truck.set('zone', zone);
        this.revision++;
    }

    @action toggleActive(isActive) {
        this.setStatus(isActive ? 'active' : 'inactive');
    }

    @action setStatus(status) {
        this.truck.set('status', status);
        this.revision++;
    }

    @action toggleCatalog(catalog) {
        const catalogs = this.truck.catalogs;

        if (this.assignedIds.has(catalog.id)) {
            catalogs.removeObject(catalog);
        } else {
            catalogs.pushObject(catalog);
        }

        this.revision++;
    }

    @task *save() {
        try {
            yield this.truck.save();
            this.initialCatalogIds = [...this.assignedIds].sort().join(',');
            this.revision++;
            this.notifications.success(this.intl.t('storefront.trucks.panel.saved'));
            this.args.onSaved?.(this.truck);
        } catch (error) {
            this.notifications.serverError(error);
        }
    }

    @action discard() {
        if (this.truck?.isNew) {
            this.args.onClose?.();
            return;
        }

        this.truck.rollbackAttributes();
        this.revision++;
    }

    @action close() {
        if (this.truck?.isNew && !this.truck.isSaving) {
            this.truck.rollbackAttributes();
        }

        this.args.onClose?.();
    }
}
