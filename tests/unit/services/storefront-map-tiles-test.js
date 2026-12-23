import { module, test } from 'qunit';
import { setupTest } from 'dummy/tests/helpers';
import Service from '@ember/service';
import { tileSourceFrom, MAP_SETTINGS_TTL } from '@fleetbase/storefront-engine/services/storefront-map-tiles';

module('Unit | Service | storefront-map-tiles', function (hooks) {
    setupTest(hooks);

    hooks.beforeEach(function () {
        const context = this;
        this.requests = [];
        this.answer = () =>
            Promise.resolve({ leafletTilePreset: 'maptiler', maptilerApiKey: 'm1', leafletTileUrl: '', leafletDarkTileUrl: '', mapTheme: 'dark', googleMapsApiKey: 'not-for-tiles' });
        this.owner.register(
            'service:fetch',
            class extends Service {
                get(path) {
                    context.requests.push(path);
                    return context.answer();
                }
            }
        );
        this.service = this.owner.lookup('service:storefront-map-tiles');
    });

    test("it loads Fleet-Ops' map settings once a minute and keeps only the tile settings", async function (assert) {
        assert.strictEqual(this.service.tileSource, null, 'nothing before it loads');

        const [first, second] = await Promise.all([this.service.load(), this.service.load()]);
        assert.deepEqual(this.requests, ['fleet-ops/settings/map'], 'one request for maps opening together');
        assert.strictEqual(first, second);
        assert.deepEqual(first, { leafletTilePreset: 'maptiler', stadiaApiKey: undefined, maptilerApiKey: 'm1', leafletTileUrl: '', leafletDarkTileUrl: '', mapTheme: 'dark' });

        await this.service.load();
        assert.strictEqual(this.requests.length, 1, 'within the minute: the settings it has');

        this.service.loadedAt = Date.now() - MAP_SETTINGS_TTL - 1;
        await this.service.load();
        assert.strictEqual(this.requests.length, 2, 'after it: asked again');
    });

    test('a failed request keeps what it had', async function (assert) {
        this.answer = () => Promise.reject(new Error('no fleet-ops'));
        assert.strictEqual(await this.service.load(), null, 'the keyless tiles');

        this.service.tileSource = { leafletTilePreset: 'osm', mapTheme: 'auto' };
        this.service.loadedAt = 0;
        assert.deepEqual(await this.service.load(), { leafletTilePreset: 'osm', mapTheme: 'auto' });
    });

    test('tileSourceFrom', function (assert) {
        assert.strictEqual(tileSourceFrom(null), null);
        assert.strictEqual(tileSourceFrom('x'), null);
        assert.strictEqual(tileSourceFrom({ mapTheme: 'sepia' }).mapTheme, 'auto', 'an unknown theme follows the console');
    });
});
