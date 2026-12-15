import Component from '@glimmer/component';
import { tracked } from '@glimmer/tracking';
import { action, get } from '@ember/object';
import { next } from '@ember/runloop';
import { truckLatLng } from './map';

const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const TILE_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const MARKER_SIZE = 32;

/** The type of the layer the trucks page puts on the backdrop (`Storefront::Truck::MapLayer`). */
export const TRUCKS_LAYER = 'storefront-trucks';

/**
 * Room the canvas chrome takes over the map, so fitting the trucks keeps them clear of the
 * top bar, the dock and the page's own panel on the left.
 */
const FIT_PADDING = { paddingTopLeft: [360, 110], paddingBottomRight: [48, 120], maxZoom: 15 };

/** The trucks layer in the backdrop's merged state, or null. */
export function trucksLayerOf(state) {
    for (const group of state?.layers ?? []) {
        const layer = (group?.layers ?? []).find((candidate) => candidate?.type === TRUCKS_LAYER);
        if (layer) {
            return layer;
        }
    }
    return null;
}

/**
 * `Storefront::Truck::BackdropMap` — the map Storefront registers as the canvas backdrop of its
 * trucks pages (extension.js). The page's map view puts its trucks on it as a layer; without
 * that layer (the table and grid views) the canvas' dot grid shows.
 *
 * Each truck with a position is a marker of its vehicle's avatar, turned to its heading. Hovering
 * shows its card as a tooltip; clicking opens the card as a popover with Open truck. The cards are
 * components rendered into the tooltip's and popover's elements.
 *
 * The map is created the first time trucks arrive and kept, hidden under the dot grid, when the
 * page goes back to a list, so switching views does not reload its tiles.
 *
 * Arguments come as `@params` (`state`, `isActive`) from the backdrop host.
 */
export default class StorefrontTruckBackdropMapComponent extends Component {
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
        return trucksLayerOf(this.params.state);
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
        L.tileLayer(TILE_URL, { attribution: TILE_ATTRIBUTION, maxZoom: 19 }).addTo(this.map);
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
            this.map?.closeTooltip?.();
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

        for (const truck of this.trucks) {
            const latlng = truckLatLng(truck);
            if (!latlng) {
                continue;
            }
            const id = get(truck, 'id') ?? get(truck, 'public_id');
            seen.add(id);
            points.push(latlng);

            let entry = this.markers.get(id);
            if (!entry) {
                entry = this.createMarker(L, truck, latlng);
                this.markers.set(id, entry);
            } else {
                entry.truck = truck;
                entry.marker.setLatLng(latlng);
                entry.marker.setIcon(this.iconFor(L, truck));
                entry.marker.setRotationAngle?.(this.headingOf(truck));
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

    headingOf(truck) {
        return Number(get(truck, 'vehicle.heading') ?? 0) || 0;
    }

    iconFor(L, truck) {
        const url = get(truck, 'vehicle.avatar_url') || get(truck, 'vehicle.avatarUrl');
        if (!url) {
            return new L.Icon.Default();
        }
        return L.icon({ iconUrl: url, iconSize: [MARKER_SIZE, MARKER_SIZE], iconAnchor: [MARKER_SIZE / 2, MARKER_SIZE / 2], className: 'storefront-truck-marker' });
    }

    createMarker(L, truck, latlng) {
        const id = get(truck, 'id') ?? get(truck, 'public_id');
        const tooltipElement = document.createElement('div');
        const popupElement = document.createElement('div');
        const marker = L.marker(latlng, { icon: this.iconFor(L, truck), rotationAngle: this.headingOf(truck), rotationOrigin: 'center center', riseOnHover: true });

        // Before the tooltip's own handler: a marker in the map's upper half shows its card
        // below it, so the card does not open under the top bar.
        marker.on('mouseover', () => this.placeTooltip(marker));
        marker.bindTooltip(tooltipElement, { direction: 'top', offset: [0, -MARKER_SIZE / 2], sticky: false, className: 'storefront-truck-map-tooltip', opacity: 1 });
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

        return { id, truck, marker, tooltipElement, popupElement };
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
