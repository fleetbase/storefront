import { get } from '@ember/object';
import { ExtensionComponent } from '@fleetbase/ember-core/contracts';
import truckPresence from './truck-presence';
import { storeLogoUrl } from '../components/storefront/network/store-avatar';

/** Fleet-Ops draws the labels and cards of every map's markers; see its utils/marker-cards for what one says. */
export const MARKER_CARDS = new ExtensionComponent('@fleetbase/fleetops-engine', 'map/plain-cards');

const joined = (parts) => parts.filter(Boolean).join(' · ') || null;

export function truckName(truck) {
    return get(truck, 'vehicle.display_name') ?? get(truck, 'vehicle.plate_number') ?? get(truck, 'public_id') ?? '';
}

/**
 * A food truck: whether it is serving and what, where, and who drives it.
 *
 * @param {Object} intl
 * @param {Object} truck
 * @param {Object} [on] `{ latlng, onOpen, onOpenVehicle }`: where it is, and each `(truck)`
 */
export function truckCard(intl, truck, { latlng, onOpen, onOpenVehicle } = {}) {
    const { status, labelKey, catalog } = truckPresence(truck);
    const isServing = status === 'online';
    const presence = intl.t(isServing ? 'storefront.trucks.card.serving-now' : labelKey);
    const avatar = get(truck, 'vehicle.avatar_url');
    const orders = get(truck, 'today.orders');

    return {
        name: truckName(truck),
        line: joined([presence, orders === null || orders === undefined ? null : intl.t('storefront.trucks.card.orders-today', { count: Number(orders) })]),
        tone: isServing ? 'on' : status === 'warning' ? 'stopped' : 'off',
        image: avatar ? { url: avatar } : { icon: 'truck' },
        identifier: get(truck, 'vehicle.plate_number'),
        online: Boolean(get(truck, 'vehicle.online')),
        badge: presence,
        badgeTone: isServing ? 'ok' : status === 'warning' ? 'warn' : null,
        facts: [
            { label: intl.t('storefront.trucks.panel.service-area'), value: get(truck, 'service_area.name') },
            { label: intl.t('storefront.trucks.panel.zone'), value: get(truck, 'zone.name') },
            { label: intl.t('storefront.trucks.card.menu'), value: catalog },
            { label: intl.t('storefront.trucks.card.driver'), value: get(truck, 'vehicle.driver_name') ?? get(truck, 'vehicle.driver.name') },
            { label: intl.t('storefront.trucks.panel.sections.today'), value: orders ? intl.t('storefront.trucks.card.orders-today', { count: Number(orders) }) : null },
        ],
        point: latlng ?? null,
        onOpen: onOpen ? () => onOpen(truck) : null,
        actions: [onOpenVehicle ? { key: 'open-vehicle', label: intl.t('storefront.trucks.panel.open-vehicle'), icon: 'truck', fn: () => onOpenVehicle(truck) } : null],
    };
}

/**
 * A store of a network: whether it is open for orders, and its week in the network.
 *
 * @param {Object} intl
 * @param {Object} pin `{ store, latlng, address, currency }`
 * @param {Object} [on] `{ onOpen, onManage, money }`: `(store)`, `(store)` and `(amount, currency) => String`
 */
export function storeCard(intl, { store, latlng, address, currency }, { onOpen, onManage, money } = {}) {
    const orders = Number(get(store, 'orders_7d') ?? 0);
    const revenue = get(store, 'revenue_7d');
    const online = Boolean(get(store, 'online'));
    const badge = get(store, 'isPendingApproval') ? 'awaiting-approval' : get(store, 'isSuspended') ? 'suspended' : null;
    const badgeText = badge ? intl.t(`storefront.networks.index.network.stores.${badge}`) : null;
    const logo = storeLogoUrl(store);

    return {
        name: get(store, 'name'),
        line: joined([badgeText ?? intl.t(online ? 'storefront.common.online' : 'storefront.common.offline'), intl.t('storefront.networks.overview.orders-this-week', { count: orders })]),
        tone: badge ? 'stopped' : online ? 'on' : 'off',
        image: logo ? { url: logo } : { icon: 'store' },
        identifier: get(store, 'category.name'),
        online,
        badge: badgeText,
        badgeTone: badge === 'suspended' ? 'bad' : 'warn',
        facts: [
            {
                label: intl.t('storefront.networks.overview.orders-7d'),
                value: joined([String(orders), intl.t('storefront.networks.overview.share-of-network', { share: get(store, 'share') ?? 0 })]),
            },
            { label: intl.t('storefront.networks.overview.revenue-7d'), value: revenue === null || revenue === undefined || !money ? null : money(revenue, currency) },
            { label: intl.t('storefront.networks.overview.address'), value: address },
            { label: intl.t('storefront.networks.overview.phone'), value: get(store, 'phone') },
        ],
        point: latlng ?? null,
        onOpen: onOpen ? () => onOpen(store) : null,
        actions: [onManage ? { key: 'manage', label: intl.t('storefront.networks.index.network.stores.manage'), icon: 'arrow-up-right-from-square', fn: () => onManage(store) } : null],
    };
}
