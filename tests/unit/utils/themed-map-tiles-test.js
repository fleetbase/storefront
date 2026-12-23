import { module, test } from 'qunit';
import addThemedMapTiles from '@fleetbase/storefront-engine/utils/themed-map-tiles';

const L = window.L;
const nextMutation = () => new Promise((resolve) => setTimeout(resolve, 0));

module('Unit | Utility | themed-map-tiles', function (hooks) {
    hooks.beforeEach(function () {
        this.theme = document.body.dataset.theme;
        this.element = document.createElement('div');
        this.element.style.cssText = 'width:256px;height:256px';
        document.body.appendChild(this.element);
        this.map = L.map(this.element).setView([0, 0], 2);
    });

    hooks.afterEach(function () {
        this.element.remove();
        document.body.dataset.theme = this.theme;
    });

    test('the tiles follow the console theme until the map is removed', async function (assert) {
        document.body.dataset.theme = 'light';
        const layer = addThemedMapTiles(L, this.map);

        assert.ok(this.map.hasLayer(layer));
        assert.false(layer._source.recolor, 'light: OpenStreetMap as it is');

        document.body.dataset.theme = 'dark';
        await nextMutation();
        assert.true(layer._source.recolor, 'dark: recoloured');

        this.map.remove();
        document.body.dataset.theme = 'light';
        await nextMutation();
        assert.true(layer._source.recolor, 'a removed map stops following');
    });
});

module('Unit | Utility | themed-map-tiles (company tiles)', function (hooks) {
    hooks.beforeEach(function () {
        this.theme = document.body.dataset.theme;
        this.element = document.createElement('div');
        this.element.style.cssText = 'width:256px;height:256px';
        document.body.appendChild(this.element);
        this.map = L.map(this.element).setView([0, 0], 2);
    });

    hooks.afterEach(function () {
        this.element.remove();
        document.body.dataset.theme = this.theme;
    });

    /** The storefront-map-tiles service, its settings arriving when `arrive` is called. */
    function mapTiles(tileSource) {
        let arrive;
        const service = { tileSource: null, load: () => new Promise((resolve) => (arrive = resolve)) };
        return { service, arrive: () => ((service.tileSource = tileSource), arrive(tileSource)) };
    }

    test("the company's tile style replaces the keyless tiles when its settings arrive", async function (assert) {
        document.body.dataset.theme = 'light';
        const { service, arrive } = mapTiles({ leafletTilePreset: 'stadia', stadiaApiKey: 'k1', mapTheme: 'auto' });
        const layer = addThemedMapTiles(L, this.map, service);
        assert.true(layer._source.url.includes('openstreetmap'), 'keyless until they arrive');

        await arrive();
        const url = new URL(layer._source.url);
        assert.strictEqual(url.hostname, 'tiles.stadiamaps.com', 'Stadia Maps');
        assert.strictEqual(url.searchParams.get('api_key'), 'k1', 'with the company key');

        document.body.dataset.theme = 'dark';
        await nextMutation();
        assert.true(layer._source.url.includes('alidade_smooth_dark'), 'its dark style when the console goes dark');
    });

    test("the company's theme setting wins over the console's", async function (assert) {
        document.body.dataset.theme = 'dark';
        const { service, arrive } = mapTiles({ leafletTilePreset: 'osm', mapTheme: 'light' });
        const layer = addThemedMapTiles(L, this.map, service);
        assert.true(layer._source.recolor, 'dark with the console until the settings arrive');

        await arrive();
        assert.false(layer._source.recolor, 'light, as the company set it');
    });

    test('settings arriving after the map is removed change nothing', async function (assert) {
        const { service, arrive } = mapTiles({ leafletTilePreset: 'stadia', stadiaApiKey: 'k1' });
        const layer = addThemedMapTiles(L, this.map, service);
        const before = layer._source;
        this.map.remove();

        await arrive();
        assert.strictEqual(layer._source, before);
    });
});
