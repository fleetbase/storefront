import Component from '@glimmer/component';
import { getOwner } from '@ember/application';
import { tracked } from '@glimmer/tracking';
import { action, get } from '@ember/object';
import { next } from '@ember/runloop';
import { truckLatLng } from './map';
import { truckTone } from './tile';
import { storeInitials, storeTone, storeLogoUrl } from '../network/store-avatar';
import addThemedMapTiles from '../../../utils/themed-map-tiles';

/** Text for a marker's HTML. */
function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

const MARKER_SIZE = 28;

/** The type of the layer the trucks page puts on the backdrop (`Storefront::Truck::MapLayer`). */
export const TRUCKS_LAYER = 'storefront-trucks';

/** The type of the layer a network's stores page puts on the backdrop (`Storefront::Network::StoreMapLayer`). */
export const STORES_LAYER = 'storefront-stores';

/**
 * Room the canvas chrome takes over the map, so fitting the trucks keeps them clear of the
 * top bar, the dock and the page's own panel on the left.
 */
const FIT_PADDING = { paddingTopLeft: [360, 110], paddingBottomRight: [48, 120], maxZoom: 15 };

/** The trucks layer in the backdrop's merged state, or null. */
export function trucksLayerOf(state) {
    return layerOf(state, TRUCKS_LAYER);
}

/** The first layer of `type` in the backdrop's merged state, or null. */
export function layerOf(state, type) {
    for (const group of state?.layers ?? []) {
        const layer = (group?.layers ?? []).find((candidate) => candidate?.type === type);
        if (layer) {
            return layer;
        }
    }
    return null;
}

/**
 * `Storefront::Truck::BackdropMap` — the map Storefront registers as the canvas backdrop of its
 * trucks pages and a network's stores page (extension.js). A page's map view puts its trucks, or
 * its stores, on it as a layer; without one (the table and grid views) the canvas' dot grid shows.
 *
 * A store is a round pin of its logo or initials, sized by its orders this week and ringed in its
 * status' tone; clicking opens its card as a popover (`Storefront::Network::StoreMapCard`).
 *
 * Each truck with a position is a chip of its vehicle's avatar and name in its presence's tone. Hovering
 * shows its card as a tooltip; clicking opens the card as a popover with Open truck. The cards are
 * components rendered into the tooltip's and popover's elements.
 *
 * The map is created the first time trucks arrive and kept, hidden under the dot grid, when the
 * page goes back to a list, so switching views does not reload its tiles.
 *
 * Arguments come as `@params` (`state`, `isActive`) from the backdrop host.
 */
export default class StorefrontTruckBackdropMapComponent extends Component {
    // Drawn by the backdrop host, which may render it outside the engine: the company's
    // tiles when the engine's service is there, the keyless ones otherwise.
    get storefrontMapTiles() {
        return getOwner(this)?.lookup?.('service:storefront-map-tiles') ?? null;
    }

    @tracked entries = [];
    @tracked hasMap = false;
    @tracked failed = false;

    map = null;
    layerGroup = null;
    markers = new Map();
    fittedKey = null;

    get params() {
        return this.args.params ?? this.args;
    }

    get layer() {
        return trucksLayerOf(this.params.state) ?? layerOf(this.params.state, STORES_LAYER);
    }

    get isStores() {
        return this.layer?.type === STORES_LAYER;
    }

    /** What the layer puts on the map: `{ id, kind, record, latlng, … }` for each truck or store with a position. */
    get items() {
        if (this.isStores) {
            const pins = this.layer?.stores ?? [];
            const largest = Math.max(1, ...pins.map((pin) => Number(get(pin.store, 'orders_7d') ?? 0)));

            return pins.map((pin) => ({ ...pin, id: `store:${get(pin.store, 'public_id')}`, kind: 'store', record: pin.store, largest }));
        }

        return this.trucks
            .map((truck) => ({ id: `truck:${get(truck, 'id') ?? get(truck, 'public_id')}`, kind: 'truck', record: truck, truck, latlng: truckLatLng(truck) }))
            .filter((item) => item.latlng);
    }

    get isShowing() {
        return Boolean(this.layer) && this.params.isActive !== false;
    }

    get trucks() {
        const trucks = this.layer?.trucks ?? [];
        return trucks?.toArray?.() ?? Array.from(trucks);
    }

    @action setup(element) {
        const L = window.L ?? window.leaflet;
        if (!L) {
            this.failed = true;
            return;
        }
        this.map = L.map(element, { zoomControl: false, attributionControl: true, worldCopyJump: true });
        L.control.zoom({ position: 'bottomright' }).addTo(this.map);
        addThemedMapTiles(L, this.map, this.storefrontMapTiles);
        this.layerGroup = L.layerGroup().addTo(this.map);
        this.map.setView([0, 0], 2);
        this.sync();
    }

    /** Runs when the layer changes: creates the map the first time, then puts the trucks on it. */
    @action layerChanged() {
        if (this.isShowing && !this.hasMap) {
            // The element renders next; `setup` syncs once it is there.
            next(() => {
                if (!this.isDestroying && !this.isDestroyed) {
                    this.hasMap = true;
                }
            });
            return;
        }
        if (!this.isShowing) {
            // Back to a list: nothing of the map stays open over it.
            this.map?.closePopup();
            this.markers.forEach((entry) => entry.marker.closeTooltip());
        }
        this.sync();
    }

    sync() {
        const L = window.L ?? window.leaflet;
        if (!L || !this.map || !this.isShowing) {
            return;
        }

        const seen = new Set();
        const entries = [];
        const points = [];

        for (const item of this.items) {
            const { id, latlng } = item;
            seen.add(id);
            points.push(latlng);

            let entry = this.markers.get(id);
            if (!entry) {
                entry = this.createMarker(L, item);
                this.markers.set(id, entry);
            } else {
                Object.assign(entry, item);
                entry.marker.setLatLng(latlng);
                entry.marker.setIcon(this.iconFor(L, item));
            }
            entries.push(entry);
        }

        for (const [id, entry] of this.markers) {
            if (!seen.has(id)) {
                entry.marker.remove();
                this.markers.delete(id);
            }
        }

        this.entries = entries.map((entry) => ({ ...entry }));
        this.fit(L, points);
        // The backdrop slot may have been hidden while the page showed a list.
        next(() => this.map?.invalidateSize());
    }

    /** Fit the trucks when the set of trucks changes, not on every refresh, so a user's pan stays. */
    fit(L, points) {
        const key = points.map((point) => point.join(',')).join('|');
        if (key === this.fittedKey) {
            return;
        }
        this.fittedKey = key;

        if (points.length === 1) {
            this.map.setView(points[0], 14);
        } else if (points.length > 1) {
            this.map.fitBounds(L.latLngBounds(points), FIT_PADDING);
        }
    }

    /**
     * A truck's marker: a chip with its vehicle's avatar and name, outlined in its presence's tone
     * (serving, active with nothing to sell, inactive), as the map mockup (A) draws them.
     */
    iconFor(L, item) {
        if (item.kind === 'store') {
            return this.storeIconFor(L, item);
        }

        const truck = item.truck;
        const name = get(truck, 'vehicle.display_name') ?? get(truck, 'vehicle.plate_number') ?? get(truck, 'public_id') ?? '';
        const avatar = get(truck, 'vehicle.avatar_url') || get(truck, 'vehicle.avatarUrl');
        const figure = avatar ? `<img src="${escapeHtml(avatar)}" alt="">` : '';

        return L.divIcon({
            className: `storefront-truck-marker is-${truckTone(truck)}`,
            html: `<span class="storefront-truck-marker__figure">${figure}</span><span class="storefront-truck-marker__name">${escapeHtml(name)}</span>`,
            iconSize: null,
            iconAnchor: [MARKER_SIZE / 2, MARKER_SIZE / 2],
        });
    }

    /**
     * A store's pin: its logo or initials in a circle 24–44px across by its share of the
     * busiest store's orders this week, ringed in its status' tone (online, offline, suspended,
     * awaiting approval), as the coverage map (B) draws them.
     */
    storeIconFor(L, item) {
        const store = item.store;
        const name = get(store, 'name') ?? '';
        const orders = Number(get(store, 'orders_7d') ?? 0);
        const size = Math.round(24 + 20 * Math.sqrt(orders / item.largest));
        const logo = storeLogoUrl(store);
        const status = get(store, 'isPendingApproval') ? 'awaiting' : get(store, 'isSuspended') ? 'suspended' : get(store, 'online') ? 'online' : 'offline';
        const face = logo ? `<img src="${escapeHtml(logo)}" alt="">` : escapeHtml(storeInitials(name));
        const fill = logo ? '' : ` style="background-color: ${storeTone(name)}; font-size: ${Math.round(size * 0.34)}px"`;

        return L.divIcon({
            className: `storefront-store-pin is-${status}`,
            html: `<span class="storefront-store-pin__face"${fill}>${face}</span>`,
            iconSize: [size, size],
            iconAnchor: [size / 2, size / 2],
        });
    }

    createMarker(L, item) {
        const { latlng } = item;
        const isTruck = item.kind === 'truck';
        const tooltipElement = document.createElement('div');
        const popupElement = document.createElement('div');
        const marker = L.marker(latlng, { icon: this.iconFor(L, item), riseOnHover: true, title: isTruck ? '' : (get(item.store, 'name') ?? '') });

        if (isTruck) {
            // Before the tooltip's own handler: a marker in the map's upper half shows its card
            // below it, so the card does not open under the top bar.
            marker.on('mouseover', () => this.placeTooltip(marker));
            marker.bindTooltip(tooltipElement, { direction: 'top', offset: [0, -MARKER_SIZE / 2], sticky: false, className: 'storefront-truck-map-tooltip', opacity: 1 });
        }
        marker.bindPopup(popupElement, {
            closeButton: false,
            offset: [0, -MARKER_SIZE / 2],
            className: 'storefront-truck-map-popover',
            minWidth: 260,
            maxWidth: 300,
            autoPanPaddingTopLeft: FIT_PADDING.paddingTopLeft,
            autoPanPaddingBottomRight: FIT_PADDING.paddingBottomRight,
        });
        // The popover replaces the tooltip while it is open.
        marker.on('popupopen', () => marker.closeTooltip());
        marker.addTo(this.layerGroup);

        return { ...item, marker, tooltipElement, popupElement };
    }

    placeTooltip(marker) {
        const tooltip = marker.getTooltip();
        if (!tooltip || !this.map) {
            return;
        }
        const below = this.map.latLngToContainerPoint(marker.getLatLng()).y < this.map.getSize().y / 2;
        tooltip.options.direction = below ? 'bottom' : 'top';
        tooltip.options.offset = [0, below ? MARKER_SIZE / 2 : -MARKER_SIZE / 2];
    }

    @action openTruck(truck) {
        this.map?.closePopup();
        this.layer?.onSelect?.(truck);
    }

    @action openStore(store) {
        this.map?.closePopup();
        this.layer?.onSelect?.(store);
    }

    @action manageStore(store) {
        this.map?.closePopup();
        this.layer?.onManage?.(store);
    }

    @action openVehicle(truck) {
        this.map?.closePopup();
        this.layer?.onOpenVehicle?.(truck);
    }

    @action teardown() {
        this.map?.remove();
        this.map = null;
        this.layerGroup = null;
        this.markers.clear();
        this.fittedKey = null;
    }
}
