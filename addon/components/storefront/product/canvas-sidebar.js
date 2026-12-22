import Component from '@glimmer/component';
import { tracked } from '@glimmer/tracking';
import { action, get } from '@ember/object';
import { inject as service } from '@ember/service';
import { task } from 'ember-concurrency';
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
 *
 * Categories can be dragged to reorder them or to nest one in another (the middle of a row nests,
 * its top and bottom edges place before or after); Alt+↑/↓ on a row moves it among its siblings.
 * A category never goes under itself or its own subcategories, nor past three levels. The move
 * is saved at once (`products/reorder-categories`) and put back if the server refuses it.
 */
export default class StorefrontProductCanvasSidebarComponent extends Component {
    @service intl;
    @service abilities;
    @service store;
    @service fetch;
    @service currentUser;
    @service notifications;
    @tracked collapsed = new Set();
    @tracked filter = '';
    @tracked draggingId = null;
    /** `{ id, zone }` while dragging over a row: zone is 'before', 'inside' or 'after'. */
    @tracked dropAt = null;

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
                isDragging: this.draggingId === category.id,
                dropZone: this.dropAt?.id === category.id ? this.dropAt.zone : null,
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

    get canReorder() {
        return this.abilities.can('storefront update product-category') && !this.filter.trim();
    }

    byId(id) {
        return this.categories.find((category) => category.id === id) ?? null;
    }

    parentIdOf(category) {
        const parentId = get(category, 'parent_uuid');

        return parentId && this.byId(parentId) ? parentId : null;
    }

    /** The category's level, 0 at the top. */
    depthOf(category) {
        let depth = 0;
        const seen = new Set([category.id]);

        for (let parentId = this.parentIdOf(category); parentId && !seen.has(parentId); parentId = this.parentIdOf(this.byId(parentId))) {
            seen.add(parentId);
            depth++;
        }

        return depth;
    }

    /** How many levels sit under the category: 0 without subcategories. */
    heightOf(category) {
        const children = this.childrenOf(category);

        return children.length ? 1 + Math.max(...children.map((child) => this.heightOf(child))) : 0;
    }

    isWithin(candidate, ancestor) {
        const seen = new Set();

        for (let at = candidate; at && !seen.has(at.id); at = this.byId(this.parentIdOf(at))) {
            if (at.id === ancestor.id) {
                return true;
            }
            seen.add(at.id);
        }

        return false;
    }

    /** Whether the dragged category may go into `parent` (null: the top level). */
    canPlaceUnder(dragged, parent) {
        if (!parent) {
            return true;
        }

        if (this.isWithin(parent, dragged)) {
            return false;
        }

        return this.depthOf(parent) + 1 + this.heightOf(dragged) < MAX_CATEGORY_DEPTH;
    }

    zoneFor(row, event) {
        const dragged = this.byId(this.draggingId);
        const box = event.currentTarget.getBoundingClientRect();
        const offset = (event.clientY - box.top) / Math.max(box.height, 1);
        const parent = this.byId(this.parentIdOf(row.category));
        const zones = [];

        if (offset > 0.3 && offset < 0.7 && this.canPlaceUnder(dragged, row.category)) {
            zones.push('inside');
        }

        if (this.canPlaceUnder(dragged, parent) && !this.isWithin(row.category, dragged)) {
            zones.push(offset < 0.5 ? 'before' : 'after');
        }

        return zones[0] ?? null;
    }

    @action startDrag(row, event) {
        if (!this.canReorder) {
            return event.preventDefault();
        }

        this.draggingId = row.id;
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', row.id);
    }

    @action dragOver(row, event) {
        if (!this.draggingId || this.draggingId === row.id) {
            this.dropAt = null;
            return;
        }

        const zone = this.zoneFor(row, event);
        this.dropAt = zone ? { id: row.id, zone } : null;

        if (zone) {
            event.preventDefault();
            event.dataTransfer.dropEffect = 'move';
        }
    }

    @action endDrag() {
        this.draggingId = null;
        this.dropAt = null;
    }

    @action drop(row, event) {
        event.preventDefault();
        const dragged = this.byId(this.draggingId);
        const zone = this.dropAt?.id === row.id ? this.dropAt.zone : null;
        this.endDrag();

        if (!dragged || !zone || dragged.id === row.id) {
            return;
        }

        if (zone === 'inside') {
            return this.moveCategory(dragged, row.category, this.childrenOf(row.category).length);
        }

        const parent = this.byId(this.parentIdOf(row.category));
        const siblings = (parent ? this.childrenOf(parent) : this.rootCategories).filter((category) => category.id !== dragged.id);
        const at = siblings.findIndex((category) => category.id === row.id);

        return this.moveCategory(dragged, parent, zone === 'before' ? at : at + 1);
    }

    /** Alt+↑ / Alt+↓ on a row moves it a place among its siblings. */
    @action moveByKey(row, event) {
        const step = { ArrowUp: -1, ArrowDown: 1 }[event.key];

        if (!step || !event.altKey || !this.canReorder) {
            return;
        }

        event.preventDefault();
        const parent = this.byId(this.parentIdOf(row.category));
        const siblings = parent ? this.childrenOf(parent) : this.rootCategories;
        const to = siblings.findIndex((category) => category.id === row.id) + step;

        if (to >= 0 && to < siblings.length) {
            this.moveCategory(row.category, parent, to);
        }
    }

    get rootCategories() {
        return this.categories.filter((category) => !this.parentIdOf(category)).sort((a, b) => Number(get(a, 'order') ?? 0) - Number(get(b, 'order') ?? 0));
    }

    moveCategory(category, parent, index) {
        if (!this.canPlaceUnder(category, parent)) {
            return;
        }

        const siblings = (parent ? this.childrenOf(parent) : this.rootCategories).filter((sibling) => sibling.id !== category.id);
        siblings.splice(Math.max(0, Math.min(index, siblings.length)), 0, category);

        return this.saveMove.perform(siblings.map((sibling, order) => ({ uuid: sibling.id, parent_uuid: parent?.id ?? null, order })));
    }

    /** Writes a category's parent and order into the store without marking it as edited. */
    pushPlacement({ uuid, parent_uuid, order }) {
        this.store.push({
            data: {
                id: uuid,
                type: 'category',
                attributes: { parent_uuid, order: String(order).padStart(4, '0') },
                relationships: { parent: { data: parent_uuid ? { id: parent_uuid, type: 'category' } : null } },
            },
        });
    }

    /** Saves the new placement at once and shows it straight away; a refusal puts it back. */
    @task({ enqueue: true }) *saveMove(placements) {
        const before = placements.map(({ uuid }) => {
            const category = this.byId(uuid);

            return { uuid, parent_uuid: this.parentIdOf(category), order: Number(get(category, 'order') ?? 0) };
        });

        placements.forEach((placement) => this.pushPlacement(placement));

        // The new parent opens, so the moved category stays in sight.
        const parentId = placements[0]?.parent_uuid;
        if (parentId && this.collapsed.has(parentId)) {
            const next = new Set(this.collapsed);
            next.delete(parentId);
            this.collapsed = next;
        }

        try {
            yield this.fetch.post('products/reorder-categories', { store: this.currentUser.getOption('activeStorefront'), categories: placements }, { namespace: 'storefront/int/v1' });
        } catch (error) {
            before.forEach((placement) => this.pushPlacement(placement));
            this.notifications.serverError(error);
        }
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
