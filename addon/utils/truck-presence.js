import { get } from '@ember/object';
import { catalogServingNow } from '../components/storefront/truck/panel';

/**
 * What a store needs to know about a truck at a glance, as `{ status, labelKey, catalog? }`
 * for a `Badge`: inactive, active with no catalog, active with no catalog in its hours, or
 * serving a catalog. Whether its vehicle reports online has no say.
 *
 * @param {Object} truck A `food-truck` record
 * @param {Date} [now]
 * @returns {{ status: String, labelKey: String, catalog?: String }}
 */
export default function truckPresence(truck, now = new Date()) {
    if (!truck || get(truck, 'status') !== 'active') {
        return { status: 'inactive', labelKey: 'storefront.trucks.card.inactive' };
    }

    const catalogs = get(truck, 'catalogs');
    const list = catalogs ? (catalogs.toArray?.() ?? Array.from(catalogs)) : [];

    if (list.length === 0) {
        return { status: 'warning', labelKey: 'storefront.trucks.card.no-catalog' };
    }

    const serving = list.filter((catalog) => get(catalog, 'status') !== 'draft' && catalogServingNow(catalog, now));

    if (serving.length === 0) {
        return { status: 'warning', labelKey: 'storefront.trucks.card.no-catalog-in-hours' };
    }

    return { status: 'online', labelKey: 'storefront.trucks.card.serving', catalog: get(serving[0], 'name') };
}
