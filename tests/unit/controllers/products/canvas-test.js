import { module, test } from 'qunit';
import { setupTest } from 'dummy/tests/helpers';
import { shellState } from '@fleetbase/ember-ui/services/shell';

module('Unit | Controller | products/index | canvas (S3)', function (hooks) {
    setupTest(hooks);

    hooks.afterEach(function () {
        shellState.reset();
    });

    function setup(owner, { allowed = () => true } = {}) {
        const controller = owner.lookup('controller:products/index');
        const ran = [];
        controller.intl = { t: (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key) };
        controller.abilities = { can: allowed };
        controller.manageAddons = () => ran.push('addons');
        controller.importProducts = () => ran.push('import');
        controller.productsIndexIndexController = { sort: 'name', page: 3 };
        controller.productsIndexCategoryController = {
            editCategory: (category) => ran.push(['edit', category.id]),
            deleteCategory: () => ran.push('delete'),
        };
        return { controller, ran };
    }

    test('it follows the shell layout', function (assert) {
        const { controller } = setup(this.owner);
        assert.false(controller.isCanvas);

        shellState.explicitLayout = 'canvas';
        assert.true(controller.isCanvas);
    });

    test('the pill shows Grid and Table with the product count', function (assert) {
        const { controller } = setup(this.owner);
        assert.deepEqual(controller.canvasViews, [
            { id: 'grid', label: 'storefront.products.index.view-grid' },
            { id: 'list', label: 'storefront.products.canvas.view-table', count: undefined },
        ]);

        controller.summary = { total: 162 };
        assert.strictEqual(controller.canvasViews[1].count, 162);
    });

    test('the card counts the store, or the open category and those under it', function (assert) {
        const { controller } = setup(this.owner);
        assert.strictEqual(controller.productCount, 0, 'no summary yet');

        controller.summary = { total: 162, by_category: { fresh: 30, fruit: 12, bakery: 18 } };
        assert.strictEqual(controller.productCount, 162);

        controller.model = [
            { id: 'fresh', name: 'Fresh', parent_uuid: null },
            { id: 'fruit', name: 'Fruit', parent_uuid: 'fresh' },
            { id: 'bakery', name: 'Bakery', parent_uuid: null },
            { id: 'empty', name: 'Empty', parent_uuid: 'fresh' },
        ];
        controller.category = controller.model[0];
        assert.strictEqual(controller.productCount, 42);
    });

    test('sort choices are menu items with the current one checked', function (assert) {
        const { controller } = setup(this.owner);
        const items = controller.canvasSortItems;

        assert.deepEqual(
            items.map(({ label, checked }) => [label, checked]),
            [
                ['storefront.products.sort.recently-updated', false],
                ['storefront.products.sort.newest', false],
                ['storefront.products.sort.name', true],
                ['storefront.products.sort.price-low', false],
                ['storefront.products.sort.price-high', false],
            ]
        );

        items[3].action();
        assert.strictEqual(controller.productsIndexIndexController.sort, 'price');
        assert.strictEqual(controller.productsIndexIndexController.page, 1);
    });

    test('More holds add-ons and import, and the open category’s edit and delete', function (assert) {
        const { controller, ran } = setup(this.owner, { allowed: (permission) => !permission.includes('delete') && permission !== 'storefront import product' });

        assert.deepEqual(
            controller.canvasMoreItems.map(({ label, disabled }) => [label, disabled]),
            [
                ['storefront.products.index.manage-addons', false],
                ['storefront.common.import', true],
            ]
        );

        controller.category = { id: 'fresh', slug: 'fresh' };
        const items = controller.canvasMoreItems;
        assert.deepEqual(
            items.map(({ label, disabled }) => [label, disabled]),
            [
                ['storefront.products.index.manage-addons', false],
                ['storefront.common.import', true],
                ['storefront.products.index.edit-category', false],
                ['storefront.products.index.delete-category', true],
            ]
        );

        items.forEach((item) => item.action());
        assert.deepEqual(ran, ['addons', 'import', ['edit', 'fresh'], 'delete']);
    });
});
