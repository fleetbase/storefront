import createThemedTileLayer from '@fleetbase/ember-ui/utils/themed-tile-layer';
import { resolveMapTileSource } from '@fleetbase/ember-ui/utils/map-tile-presets';
import { resolveMapTheme, onConsoleThemeChange } from '@fleetbase/ember-ui/utils/map-theme';

/**
 * Add the company's map tiles to a Leaflet map, light or dark with the map theme.
 *
 * The tiles are the ones chosen in Fleet-Ops' map settings (preset, API keys, custom URLs),
 * read through the `storefront-map-tiles` service; until they load, or without them, the
 * map shows the keyless OpenStreetMap tiles. A theme flip or the settings arriving
 * cross-fades to the other tiles in place; the map and its markers stay. The watch ends
 * when the map is removed.
 *
 * @param {Object} L the Leaflet namespace
 * @param {L.Map} map
 * @param {Object} [mapTiles] the storefront-map-tiles service
 * @return {L.LayerGroup} the themed tile layer
 */
export default function addThemedMapTiles(L, map, mapTiles = null) {
    let removed = false;
    const source = () => {
        const settings = mapTiles?.tileSource ?? null;
        return resolveMapTileSource(settings, resolveMapTheme(settings?.mapTheme ?? 'auto'));
    };
    const layer = createThemedTileLayer(L, source()).addTo(map);
    const stop = onConsoleThemeChange(() => layer.setSource(source()));

    map.once('unload', () => {
        removed = true;
        stop();
    });
    mapTiles?.load().then(() => removed || layer.setSource(source()));

    return layer;
}
