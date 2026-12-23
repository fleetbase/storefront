import { module, test } from 'qunit';
import { setupRenderingTest } from 'dummy/tests/helpers';
import { render, click, settled } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';

const product = (overrides = {}) => ({
    id: 'product_1',
    name: 'Hokkaido milk bread',
    status: 'published',
    price: 680,
    currency: 'SGD',
    is_available: true,
    primary_image_url: 'https://example.com/bread.png',
    ...overrides,
});

module('Integration | Component | storefront/product/card (compact, S3)', function (hooks) {
    setupRenderingTest(hooks);

    hooks.beforeEach(function () {
        this.toggled = [];
        this.toggle = (item) => this.toggled.push(item.id);
    });

    test('a compact card is the photo, the name, the price and the stock', async function (assert) {
        this.product = product({ inventory: { tracked: true, low: false, available_total: 24 } });
        await render(hbs`<Storefront::Product::Card @compact={{true}} @product={{this.product}} @editRoute="index" @onToggleSelect={{this.toggle}} />`);

        assert.dom('[data-test-compact-card]').exists();
        assert.dom('[data-test-product-image]').hasTagName('img');
        assert.dom('[data-test-product-name]').hasText('Hokkaido milk bread');
        assert.dom('[data-test-product-price]').includesText('6.80');
        assert.dom('[data-test-product-stock]').hasText('24 in stock');
        assert.dom('[data-test-product-stock]').hasClass('is-success');

        await click('[data-test-product-select]');
        assert.deepEqual(this.toggled, ['product_1']);
    });

    test('the stock pill: low, out, untracked and draft', async function (assert) {
        this.product = product({ inventory: { tracked: true, low: true, available_total: 3 } });
        await render(hbs`<Storefront::Product::Card @compact={{true}} @product={{this.product}} @editRoute="index" @isSelected={{this.selected}} />`);
        assert.dom('[data-test-product-stock]').hasText('3 left');
        assert.dom('[data-test-product-stock]').hasClass('is-warning');
        assert.dom('[data-test-product-select]').doesNotExist('no selection handler, no check');

        this.set('product', product({ inventory: { tracked: true, low: true } }));
        await settled();
        assert.dom('[data-test-product-stock]').hasText('0 left');

        this.set('product', product({ is_available: false }));
        await settled();
        assert.dom('[data-test-product-stock]').hasText('Out of stock');
        assert.dom('[data-test-product-stock]').hasClass('is-danger');

        this.set('product', product({ inventory: { tracked: true, low: false } }));
        await settled();
        assert.dom('[data-test-product-stock]').hasText('0 in stock');

        this.set('product', product());
        await settled();
        assert.dom('[data-test-product-stock]').hasText('In stock');

        this.set('product', product({ status: 'draft' }));
        this.set('selected', true);
        await settled();
        assert.dom('[data-test-product-stock]').hasText('Draft');
        assert.dom('[data-test-product-stock]').hasClass('is-muted');
        assert.dom('[data-test-compact-card]').hasClass('is-draft');
        assert.dom('[data-test-compact-card]').hasClass('is-selected');
    });

    test('a sale shows the sale price; no photo or name says so', async function (assert) {
        this.product = product({ is_on_sale: true, sale_price: 500, primary_image_url: null, name: null });
        await render(hbs`<Storefront::Product::Card @compact={{true}} @product={{this.product}} @editRoute="index" />`);

        assert.dom('[data-test-product-price]').includesText('5.00');
        assert.dom('[data-test-product-image]').hasText('No photo');
        assert.dom('[data-test-product-name]').hasText('Untitled product');
    });
});
