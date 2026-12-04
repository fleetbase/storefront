import Component from '@glimmer/component';
import { inject as service } from '@ember/service';
import { action, get } from '@ember/object';
import { getOwner } from '@ember/application';
import { task } from 'ember-concurrency';
import { format } from 'date-fns';
import config from '../../../config/environment';
import { flattenCategoryTree } from '../../../utils/category-tree';

/**
 * `Storefront::Product::CanvasFilters` — the products page's filter panel on the
 * canvas (S3): categories as checks, status and stock as chips, and today's
 * orders for the store with a way to open them in a tab.
 *
 * - `@categories` the store's product categories; `@counts` products per category id.
 * - `@activeCategory`, `@onSelect(category)`, `@onViewAll()` (also Clear).
 * - `@statusTabs` `[{ id, label, count, isActive }]` and `@onSelectStatus(tab)`.
 * - `@summary` the products summary (`low_stock`, `out_of_stock`); `@activeGroup`, `@onSelectGroup(id)`.
 * - `@store` the active store, for today's orders.
 */
export default class StorefrontProductCanvasFiltersComponent extends Component {
    @service fetch;
    @service intl;

    constructor() {
        super(...arguments);
        this.loadToday.perform();
    }

    get rows() {
        const counts = this.args.counts ?? {};
        const activeId = this.args.activeCategory?.id ?? null;

        return flattenCategoryTree(this.args.categories).map(({ category, depth }) => {
            const id = get(category, 'id');
            return { category, id, depth, name: get(category, 'name'), count: Number(counts[id] ?? 0), isActive: id === activeId };
        });
    }

    get hasFilters() {
        return Boolean(this.args.activeCategory || this.args.activeGroup || this.args.statusTabs?.some((tab) => tab.isActive && tab.id !== 'all'));
    }

    get stockChips() {
        const summary = this.args.summary ?? {};
        const group = this.args.activeGroup;

        return [
            { id: null, label: this.intl.t('storefront.products.canvas.stock-any'), isActive: group !== 'low-stock' && group !== 'out-of-stock' },
            { id: 'low-stock', label: this.intl.t('storefront.products.canvas.stock-low', { count: Number(summary.low_stock ?? 0) }), isActive: group === 'low-stock' },
            { id: 'out-of-stock', label: this.intl.t('storefront.products.canvas.stock-out', { count: Number(summary.out_of_stock ?? 0) }), isActive: group === 'out-of-stock' },
        ];
    }

    get storeName() {
        return this.args.store ? get(this.args.store, 'name') : null;
    }

    /** The console's workspace, when it has tabs. */
    get workspace() {
        return getOwner(this).lookup('service:workspace') ?? null;
    }

    get canOpenOrders() {
        return typeof this.workspace?.openTab === 'function';
    }

    @task *loadToday() {
        const store = this.args.store ? get(this.args.store, 'id') : null;

        if (!store) {
            return null;
        }

        const today = format(new Date(), 'yyyy-MM-dd');

        try {
            return yield this.fetch.get('actions/metrics', { store, start: today, end: today }, { namespace: 'storefront/int/v1' });
        } catch {
            return null;
        }
    }

    @action toggleCategory(row) {
        if (row.isActive) {
            return this.args.onViewAll?.();
        }

        return this.args.onSelect?.(row.category);
    }

    @action selectStock(chip) {
        if (chip.id) {
            return this.args.onSelectGroup?.(chip.id);
        }

        return this.args.onSelectStatus?.('all');
    }

    @action openOrders() {
        this.workspace.openTab(`${config.mountedEngineRoutePrefix}.orders.index`, { title: this.intl.t('storefront.products.canvas.orders-tab') });
    }
}
