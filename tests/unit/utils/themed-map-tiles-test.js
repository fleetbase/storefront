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
