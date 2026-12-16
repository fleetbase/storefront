import createThemedTileLayer from '@fleetbase/ember-ui/utils/themed-tile-layer';
import { resolveMapTileSource } from '@fleetbase/ember-ui/utils/map-tile-presets';
import { resolveMapTheme, onConsoleThemeChange } from '@fleetbase/ember-ui/utils/map-theme';

/**
 * Add the keyless map tiles to a Leaflet map, light or dark with the console theme.
 *
 * A theme flip cross-fades to the other tiles in place; the map and its markers stay.
 * The watch ends when the map is removed.
 *
 * @param {Object} L the Leaflet namespace
 * @param {L.Map} map
 * @return {L.LayerGroup} the themed tile layer
 */
export default function addThemedMapTiles(L, map) {
    const source = () => resolveMapTileSource(null, resolveMapTheme('auto'));
    const layer = createThemedTileLayer(L, source()).addTo(map);
    const stop = onConsoleThemeChange(() => layer.setSource(source()));
    map.once('unload', stop);

    return layer;
}
