import Component from '@glimmer/component';
import { inject as service } from '@ember/service';
import { action, get } from '@ember/object';
import { truckLatLng } from './map';
import truckPresence from '../../../utils/truck-presence';
import addThemedMapTiles from '../../../utils/themed-map-tiles';

/** The marker's tone for a presence status: serving, active with nothing to sell, or inactive. */
export function truckTone(truck) {
    const status = truckPresence(truck).status;

    return status === 'online' ? 'ok' : status === 'warning' ? 'warn' : 'muted';
}

/**
 * `Storefront::Truck::Tile` — a small map that does not move, centred on where a truck's
 * vehicle last reported (`@truck`), for the trucks grid's cards. Without a position it says so.
 */
export default class StorefrontTruckTileComponent extends Component {
    @service storefrontMapTiles;
    @service intl;

    map = null;
    marker = null;

    get truck() {
        return this.args.truck;
    }

    get latlng() {
        return truckLatLng(this.truck);
    }

    /** Where the truck serves, as the tile's caption: its zone, else its service area. */
    get placeName() {
        return get(this.truck, 'zone.name') ?? get(this.truck, 'service_area.name') ?? null;
    }

    get label() {
        const name = get(this.truck, 'vehicle.display_name') ?? get(this.truck, 'public_id') ?? '';

        return this.placeName ? `${name} · ${this.placeName}` : name;
    }

    markerIcon(L) {
        return L.divIcon({
            className: `storefront-truck-tile__marker is-${truckTone(this.truck)}`,
            html: '<span></span>',
            iconSize: [22, 22],
            iconAnchor: [11, 11],
        });
    }

    @action setup(element) {
        const L = window.L ?? window.leaflet;
        if (!L || !this.latlng) {
            return;
        }

        this.map = L.map(element, {
            zoomControl: false,
            attributionControl: false,
            dragging: false,
            scrollWheelZoom: false,
            doubleClickZoom: false,
            boxZoom: false,
            keyboard: false,
            touchZoom: false,
            tap: false,
        });
        addThemedMapTiles(L, this.map, this.storefrontMapTiles);
        this.map.setView(this.latlng, 15);
        this.marker = L.marker(this.latlng, { icon: this.markerIcon(L), interactive: false, keyboard: false }).addTo(this.map);
        // The card lays out after insert.
        setTimeout(() => this.map?.invalidateSize(), 50);
    }

    @action refresh() {
        const L = window.L ?? window.leaflet;
        if (!L || !this.map || !this.latlng) {
            return;
        }
        this.map.setView(this.latlng, this.map.getZoom());
        this.marker?.setLatLng(this.latlng);
        this.marker?.setIcon(this.markerIcon(L));
    }

    @action teardown() {
        this.map?.remove();
        this.map = null;
        this.marker = null;
    }
}
