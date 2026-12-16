import Component from '@glimmer/component';
import { tracked } from '@glimmer/tracking';
import { action, get } from '@ember/object';
import { inject as service } from '@ember/service';
import { MAX_CATEGORY_DEPTH } from '../../../utils/category-tree';

/**
 * `Storefront::Product::CanvasSidebar` — the products window's left column on the canvas (E1):
 * "All products" with the store's count, the category tree with counts (a category counts the
 * products under it too), the smart groups from the products summary, and Uncategorised.
 *
 * - `@categories` the store's product categories; `@counts` products per category id; `@summary`.
 * - `@activeCategory`, `@activeGroup`; `@onSelect(category)`, `@onViewAll()`, `@onSelectGroup(id)`.
 * - `@onCreate()` a new top-level category; `@onCreateSubcategory(parent)`, `@onEdit(category)`,
 *   `@onNewProduct(category)`, `@onDelete(category)` for a row's ⋯ menu.
 */
export default class StorefrontProductCanvasSidebarComponent extends Component {
    @service intl;
    @service abilities;
    @tracked collapsed = new Set();
    @tracked filter = '';

    get categories() {
        return this.args.categories?.toArray?.() ?? Array.from(this.args.categories ?? []);
    }

    get total() {
        return this.args.summary?.total ?? null;
    }

    childrenOf(parent) {
        return this.categories.filter((category) => get(category, 'parent_uuid') === parent.id).sort((a, b) => Number(get(a, 'order') ?? 0) - Number(get(b, 'order') ?? 0));
    }

    countFor(category) {
        const own = Number(this.args.counts?.[category.id] ?? 0);

        return this.childrenOf(category).reduce((sum, child) => sum + this.countFor(child), own);
    }

    /** A filtered tree keeps a match's parents, so it stays in place. */
    matches(category) {
        const needle = this.filter.trim().toLowerCase();

        if (!needle) {
            return true;
        }

        return (
            String(get(category, 'name') ?? '')
                .toLowerCase()
                .includes(needle) || this.childrenOf(category).some((child) => this.matches(child))
        );
    }

    get rows() {
        const ids = new Set(this.categories.map((category) => category.id));
        const roots = this.categories.filter((category) => !get(category, 'parent_uuid') || !ids.has(get(category, 'parent_uuid')));
        const activeId = this.args.activeCategory?.id ?? null;
        const filtering = Boolean(this.filter.trim());
        const rows = [];
        const walk = (category, depth) => {
            if (!this.matches(category)) {
                return;
            }

            const children = this.childrenOf(category);
            const isCollapsed = !filtering && this.collapsed.has(category.id);
            rows.push({
                category,
                id: category.id,
                depth,
                name: get(category, 'name'),
                count: this.countFor(category),
                hasChildren: children.length > 0,
                isCollapsed,
                isActive: category.id === activeId,
                menu: this.menuFor(category, depth),
            });

            if (!isCollapsed) {
                children.forEach((child) => walk(child, depth + 1));
            }
        };

        roots.sort((a, b) => Number(get(a, 'order') ?? 0) - Number(get(b, 'order') ?? 0)).forEach((root) => walk(root, 0));

        return rows;
    }

    /** A row's ⋯ menu: edit, new subcategory (above the third level), new product here, delete. */
    menuFor(category, depth) {
        const can = (permission) => this.abilities.can(permission);
        const items = [{ label: this.intl.t('storefront.products.canvas.edit-category'), action: () => this.args.onEdit?.(category), disabled: !can('storefront update product-category') }];

        if (depth < MAX_CATEGORY_DEPTH - 1) {
            items.push({
                label: this.intl.t('storefront.products.sidebar.new-subcategory'),
                action: () => this.args.onCreateSubcategory?.(category),
                disabled: !can('storefront create product-category'),
            });
        }

        items.push(
            { label: this.intl.t('storefront.products.canvas.new-product-here'), action: () => this.args.onNewProduct?.(category), disabled: !can('storefront create product') },
            { separator: true },
            { label: this.intl.t('storefront.products.canvas.delete-category'), action: () => this.args.onDelete?.(category), disabled: !can('storefront delete product-category') }
        );

        return items;
    }

    /** "+" starts a category under the selected one, when that one can still take subcategories. */
    get newCategoryParent() {
        const active = this.args.activeCategory;
        const row = active ? this.rows.find((candidate) => candidate.id === active.id) : null;

        return row && row.depth < MAX_CATEGORY_DEPTH - 1 ? active : null;
    }

    get isAll() {
        return !this.args.activeCategory && !this.args.activeGroup;
    }

    /** The smart groups the summary already counts. */
    get groups() {
        const summary = this.args.summary ?? {};

        return [
            { id: 'out-of-stock', tone: 'danger', label: this.intl.t('storefront.products.groups.out-of-stock'), count: summary.out_of_stock ?? 0 },
            { id: 'low-stock', tone: 'warning', label: this.intl.t('storefront.products.groups.low-stock'), count: summary.low_stock ?? 0 },
            { id: 'drafts', tone: 'muted', label: this.intl.t('storefront.products.groups.drafts'), count: summary.draft ?? 0 },
            { id: 'recommended', tone: 'info', label: this.intl.t('storefront.products.groups.recommended'), count: summary.recommended ?? 0 },
            { id: 'on-sale', tone: 'success', label: this.intl.t('storefront.products.groups.on-sale'), count: summary.on_sale ?? 0 },
        ].map((group) => ({ ...group, isActive: this.args.activeGroup === group.id }));
    }

    get uncategorized() {
        return { id: 'uncategorized', count: this.args.summary?.uncategorized ?? 0, isActive: this.args.activeGroup === 'uncategorized' };
    }

    @action setFilter(event) {
        this.filter = event.target.value;
    }

    @action selectGroup(id) {
        return this.args.onSelectGroup?.(id);
    }

    @action toggleCollapse(category, event) {
        event?.stopPropagation?.();
        const next = new Set(this.collapsed);

        if (next.has(category.id)) {
            next.delete(category.id);
        } else {
            next.add(category.id);
        }

        this.collapsed = next;
    }
}
