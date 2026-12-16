import { get } from '@ember/object';

const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

const toArray = (list) => list?.toArray?.() ?? Array.from(list ?? []);

/** A time as the hour records store it (`22:00:00`, `9:30`) cut to `HH:mm`. */
function shortTime(value) {
    const [hours, minutes = '00'] = String(value ?? '').split(':');

    return hours ? `${hours.padStart(2, '0')}:${minutes.padStart(2, '0').slice(0, 2)}` : '';
}

/** Monday is 0, Sunday 6; anything else -1. */
function dayIndex(day) {
    const key = String(day ?? '')
        .toLowerCase()
        .slice(0, 3);

    return DAYS.findIndex((name) => name.startsWith(key));
}

const dayLabel = (index) => DAYS[index].charAt(0).toUpperCase() + DAYS[index].slice(1, 3);

/** `Mon–Fri`, `Mon, Wed, Fri`, or `Mon–Wed, Sat` for days given by index. */
function dayRanges(indexes) {
    const runs = [];

    for (const index of [...new Set(indexes)].sort((a, b) => a - b)) {
        const last = runs[runs.length - 1];
        if (last && index === last[1] + 1) {
            last[1] = index;
        } else {
            runs.push([index, index]);
        }
    }

    return runs.map(([from, to]) => (from === to ? dayLabel(from) : to === from + 1 ? `${dayLabel(from)}, ${dayLabel(to)}` : `${dayLabel(from)}–${dayLabel(to)}`)).join(', ');
}

/**
 * A catalog's hours in words: "Daily 22:00–02:00", "Mon–Fri 11:00–14:30", "Mon, Sat · varied hours";
 * with no hours of its own the catalog is served in the store's hours.
 *
 * @param {Array} hours catalog-hour records (`day_of_week`, `start`, `end`)
 * @param {Object} intl
 * @returns {String}
 */
export function catalogHoursSummary(hours, intl) {
    const list = servedHours(hours);

    if (!list.length) {
        return intl.t('storefront.catalogs.summary.store-hours');
    }

    const when = catalogHoursDays(list, intl);
    const ranges = new Set(list.map((hour) => `${shortTime(get(hour, 'start'))}–${shortTime(get(hour, 'end'))}`));

    return ranges.size === 1 ? `${when} ${[...ranges][0]}` : intl.t('storefront.catalogs.summary.varied-hours', { days: when });
}

/** Just the days a catalog is served ("Daily", "Mon–Fri"), or "Store" when it keeps the store's hours. */
export function catalogHoursDays(hours, intl) {
    const days = servedHours(hours).map((hour) => dayIndex(get(hour, 'day_of_week')));

    if (!days.length) {
        return intl.t('storefront.catalogs.summary.store');
    }

    return new Set(days).size === 7 ? intl.t('storefront.catalogs.summary.daily') : dayRanges(days);
}

function servedHours(hours) {
    return toArray(hours).filter((hour) => dayIndex(get(hour, 'day_of_week')) >= 0);
}

/** The products across a catalog's categories, each once. */
export function catalogProducts(catalog) {
    const seen = new Map();

    for (const category of toArray(get(catalog, 'categories'))) {
        for (const product of toArray(get(category, 'products'))) {
            seen.set(get(product, 'id') ?? product, product);
        }
    }

    return [...seen.values()];
}

/** Products in the catalog the store marks unavailable. */
export function catalogOutOfStockCount(catalog) {
    return catalogProducts(catalog).filter((product) => get(product, 'is_available') === false).length;
}

/** Who serves the catalog, by name ("Kopi Truck 1, Orchard Grocers"), or null when only the store does. */
export function catalogServedBy(catalog) {
    const subjects = get(catalog, 'subjects');
    const names = (Array.isArray(subjects) ? subjects : []).map((subject) => subject?.name).filter(Boolean);

    return names.length ? names.join(', ') : null;
}
