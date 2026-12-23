import { module, test } from 'qunit';
import { setupRenderingTest } from 'dummy/tests/helpers';
import { render } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import { shellState } from '@fleetbase/ember-ui/services/shell';
import { taskbarState } from '@fleetbase/ember-ui/utils/taskbar';

const products = [
    { id: 'p1', name: 'Kaya toast set', status: 'published', price: 550, currency: 'SGD', is_available: true },
    { id: 'p2', name: 'Bok choy 300 g', status: 'published', price: 240, currency: 'SGD', is_available: true },
];
products.meta = { current_page: 1, last_page: 9, total: 162, per_page: 20, from: 1, to: 20 };

module('Integration | Component | storefront/product/collection (canvas, S3)', function (hooks) {
    setupRenderingTest(hooks);

    hooks.beforeEach(function () {
        this.products = products;
        this.page = [];
        this.onPage = (page) => this.page.push(page);
    });

    hooks.afterEach(function () {
        shellState.reset();
    });

    test('on the canvas the grid is compact cards and the taskbar pages them', async function (assert) {
        shellState.explicitLayout = 'canvas';
        await render(hbs`<Storefront::Product::Collection @products={{this.products}} @viewMode="grid" @editRoute="index" @onPageChange={{this.onPage}} />`);

        assert.dom('.storefront-product-collection').hasClass('is-compact');
        assert.dom('[data-test-compact-card]').exists({ count: 2 });
        assert.dom('.floating-pagination').doesNotExist();
        assert.dom('[data-test-storefront-product-collection]').doesNotHaveClass('has-floating-pagination');

        const source = taskbarState.pager;
        assert.strictEqual(source?.meta?.total, 162, 'the pager reads the list meta');
        source.onPageChange(2);
        assert.deepEqual(this.page, [2]);
    });

    test('the canvas list is the table, not cards; outside the canvas the page keeps its pagination', async function (assert) {
        shellState.explicitLayout = 'canvas';
        await render(hbs`<Storefront::Product::Collection @products={{this.products}} @viewMode="list" @editRoute="index" />`);
        assert.dom('[data-test-products-table]').exists();
        assert.dom('.storefront-product-collection').doesNotHaveClass('is-compact');

        shellState.reset();
        await render(hbs`<Storefront::Product::Collection @products={{this.products}} @viewMode="grid" @editRoute="index" />`);
        assert.dom('[data-test-compact-card]').doesNotExist();
        assert.dom('.floating-pagination').exists();
    });
});
