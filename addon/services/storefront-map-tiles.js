import Service, { inject as service } from '@ember/service';
import { MAP_THEMES } from '@fleetbase/ember-ui/utils/map-theme';

/** How long fetched map settings are used before the next map asks again. */
export const MAP_SETTINGS_TTL = 60 * 1000;

/**
 * The company's map tile settings, as Fleet-Ops keeps them: the theme, the tile preset with
 * its Stadia Maps or MapTiler key, and the custom tile URLs. The storefront's maps draw the
 * same tiles as Fleet-Ops' through them; without them (no Fleet-Ops, or the request fails)
 * the maps keep the keyless OpenStreetMap tiles.
 */
export default class StorefrontMapTilesService extends Service {
    @service fetch;

    /** What a themed tile layer takes as its source, or null until the settings are loaded. */
    tileSource = null;
    loadedAt = 0;
    loadPromise = null;

    /**
     * Load the settings, at most once a minute; the promise answers the tile source.
     *
     * @return {Promise<Object|null>}
     */
    load() {
        if (this.loadPromise) {
            return this.loadPromise;
        }

        if (this.loadedAt && Date.now() - this.loadedAt < MAP_SETTINGS_TTL) {
            return Promise.resolve(this.tileSource);
        }

        this.loadPromise = this.fetch
            .get('fleet-ops/settings/map')
            .then((settings) => (this.tileSource = tileSourceFrom(settings)))
            .catch(() => this.tileSource)
            .finally(() => {
                this.loadedAt = Date.now();
                this.loadPromise = null;
            });

        return this.loadPromise;
    }
}

/** The tile source in Fleet-Ops' map settings, as `map-settings.tileSource` gives it there. */
export function tileSourceFrom(settings) {
    if (!settings || typeof settings !== 'object') {
        return null;
    }

    const { leafletTilePreset, stadiaApiKey, maptilerApiKey, leafletTileUrl, leafletDarkTileUrl, mapTheme } = settings;

    return { leafletTilePreset, stadiaApiKey, maptilerApiKey, leafletTileUrl, leafletDarkTileUrl, mapTheme: MAP_THEMES.includes(mapTheme) ? mapTheme : 'auto' };
}
