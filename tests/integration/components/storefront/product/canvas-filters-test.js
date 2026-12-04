import { module, test } from 'qunit';
import { setupRenderingTest } from 'dummy/tests/helpers';
import { render, click, findAll, settled } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import Service from '@ember/service';
import { format } from 'date-fns';

const TEMPLATE = hbs`<Storefront::Product::CanvasFilters
    @categories={{this.categories}}
    @counts={{this.counts}}
    @activeCategory={{this.active}}
    @onSelect={{this.select}}
    @onViewAll={{this.viewAll}}
    @statusTabs={{this.tabs}}
    @onSelectStatus={{this.selectStatus}}
    @summary={{this.summary}}
    @activeGroup={{this.group}}
    @onSelectGroup={{this.selectGroup}}
    @store={{this.store}}
/>`;

class StubFetch extends Service {
    calls = [];
    response = { orders_count: 12, dispatched_count: 9 };
    failure = null;

    async get(url, params, options) {
        this.calls.push([url, params, options]);
        if (this.failure) {
            throw this.failure;
        }
        return this.response;
    }
}

module('Integration | Component | storefront/product/canvas-filters', function (hooks) {
    setupRenderingTest(hooks);

    hooks.beforeEach(function () {
        this.owner.register('service:fetch', StubFetch);
        this.fetch = this.owner.lookup('service:fetch');
        this.calls = [];
        this.categories = [
            { id: 'fresh', name: 'Fresh produce', parent_uuid: null, order: 1 },
            { id: 'fruit', name: 'Fruit', parent_uuid: 'fresh', order: 1 },
            { id: 'bakery', name: 'Bakery', parent_uuid: null, order: 2 },
        ];
        this.counts = { fresh: 42, fruit: 7 };
        this.tabs = [
            { id: 'all', label: 'All', count: 162, isActive: true },
            { id: 'draft', label: 'Draft', count: 0, isActive: false },
        ];
        this.summary = { low_stock: 7, out_of_stock: 3 };
        this.store = { id: 'store_1', name: 'Fleetbase Market' };
        this.select = (category) => this.calls.push(['select', category.id]);
        this.viewAll = () => this.calls.push(['viewAll']);
        this.selectStatus = (tab) => this.calls.push(['status', tab.id ?? tab]);
        this.selectGroup = (id) => this.calls.push(['group', id]);
    });

    test('categories are checks in tree order with their counts; a check opens or closes one', async function (assert) {
        this.active = this.categories[2];
        await render(TEMPLATE);

        const rows = findAll('[data-test-canvas-category]');
        assert.deepEqual(
            rows.map((row) => row.textContent.replace(/\s+/g, ' ').trim()),
            ['Fresh produce 42', 'Fruit 7', 'Bakery 0']
        );
        assert.dom('[data-test-canvas-category="fruit"]').hasClass('storefront-canvas-filters__check--depth-1');
        assert.dom('[data-test-canvas-category="bakery"]').hasClass('is-active');
        assert.dom('[data-test-canvas-category="bakery"] input').isChecked();

        await click('[data-test-canvas-category="fresh"] input');
        await click('[data-test-canvas-category="bakery"] input');
        assert.deepEqual(this.calls, [['select', 'fresh'], ['viewAll']], 'checking opens it; unchecking the open one shows all');
    });

    test('with no categories it says so; no counts reads as zero', async function (assert) {
        this.categories = undefined;
        await render(TEMPLATE);
        assert.dom('.storefront-canvas-filters__empty').hasText('No categories yet');

        this.set('categories', [{ id: 'x', name: 'Pantry' }]);
        this.set('counts', undefined);
        await settled();
        assert.dom('[data-test-canvas-category="x"]').includesText('0');
    });

    test('status and stock are chips; Clear shows only once something is filtered', async function (assert) {
        await render(TEMPLATE);

        assert.dom('[data-test-canvas-filters-clear]').doesNotExist('nothing to clear');
        assert.dom('[data-test-canvas-status="all"]').hasText('All · 162');
        assert.dom('[data-test-canvas-status="all"]').hasAttribute('aria-pressed', 'true');
        assert.dom('[data-test-canvas-status="draft"]').hasText('Draft', 'no count, no number');
        assert.deepEqual(
            findAll('[data-test-canvas-stock]').map((chip) => chip.textContent.trim()),
            ['Any', 'Low · 7', 'Out · 3']
        );
        assert.dom('[data-test-canvas-stock="any"]').hasClass('is-active');

        await click('[data-test-canvas-status="draft"]');
        await click('[data-test-canvas-stock="low-stock"]');
        await click('[data-test-canvas-stock="any"]');
        assert.deepEqual(this.calls, [
            ['status', 'draft'],
            ['group', 'low-stock'],
            ['status', 'all'],
        ]);

        this.set('group', 'out-of-stock');
        await settled();
        assert.dom('[data-test-canvas-stock="out-of-stock"]').hasClass('is-active');
        assert.dom('[data-test-canvas-stock="any"]').doesNotHaveClass('is-active');
        await click('[data-test-canvas-filters-clear]');
        assert.deepEqual(this.calls.at(-1), ['viewAll']);
    });

    test('a status other than All, or an open category, can be cleared; no summary counts zero', async function (assert) {
        this.tabs = [{ id: 'draft', label: 'Draft', isActive: true }];
        this.summary = undefined;
        await render(TEMPLATE);
        assert.dom('[data-test-canvas-filters-clear]').exists();
        assert.dom('[data-test-canvas-stock="low-stock"]').hasText('Low · 0');

        this.set('tabs', undefined);
        this.set('active', this.categories[0]);
        await settled();
        assert.dom('[data-test-canvas-filters-clear]').exists();
    });

    test("today's orders for the store, and a tab to open them in", async function (assert) {
        const opened = [];
        this.owner.register(
            'service:workspace',
            class extends Service {
                openTab(route, options) {
                    opened.push([route, options.title]);
                }
            }
        );
        await render(TEMPLATE);

        const today = format(new Date(), 'yyyy-MM-dd');
        assert.deepEqual(this.fetch.calls, [['actions/metrics', { store: 'store_1', start: today, end: today }, { namespace: 'storefront/int/v1' }]]);
        assert.dom('[data-test-canvas-today]').includesText('Today at Fleetbase Market');
        assert.dom('[data-test-canvas-today]').includesText('12 orders · 9 dispatched via Fleet-Ops');

        await click('[data-test-canvas-open-orders]');
        assert.deepEqual(opened, [['console.storefront.orders.index', 'Storefront · Orders']]);
    });

    test('without a workspace there is no tab link; missing counts read as none', async function (assert) {
        this.owner.register('service:workspace', null, { instantiate: false });
        this.fetch.response = {};
        this.store = { id: 'store_1' };
        await render(TEMPLATE);

        assert.dom('[data-test-canvas-today]').includesText('Today at Store');
        assert.dom('[data-test-canvas-today]').includesText('No orders · 0 dispatched via Fleet-Ops');
        assert.dom('[data-test-canvas-open-orders]').doesNotExist();
    });

    test('no store, or a failed request, shows no today card', async function (assert) {
        this.store = undefined;
        await render(TEMPLATE);
        assert.dom('[data-test-canvas-today]').doesNotExist();
        assert.strictEqual(this.fetch.calls.length, 0);

        this.fetch.failure = new Error('offline');
        this.store = { id: 'store_1' };
        await render(TEMPLATE);
        assert.dom('[data-test-canvas-today]').doesNotExist();
    });
});
