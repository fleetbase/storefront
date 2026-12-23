import Component from '@glimmer/component';
import { tracked } from '@glimmer/tracking';
import { action, get } from '@ember/object';
import { inject as service } from '@ember/service';
import { dasherize } from '@ember/string';
import { task } from 'ember-concurrency';
import { categoryPath, flattenCategoryTree, parentCategoryOptions, MAX_CATEGORY_DEPTH } from '../../../utils/category-tree';

/**
 * `Storefront::Product::CategorySheet` — a product category edited in the sheet over the
 * products (E6, C's category editor): the products in the category on the left, as the app
 * lists them (display only), and the category's details on the right; the save bar in the footer.
 *
 * - `@category` the record (new or saved); `@isNew`; `@categories` the store's saved categories.
 * - `@onClose()`; `@onSaved(category, { isNew })`; `@onDelete(category)`;
 *   `@onNewProduct(category)`; `@onCreateSubcategory(parent)`.
 *
 * The category's own products can be dragged (or moved with Alt+↑/↓ on the grip) into the
 * order the app lists them; it is saved at once (`products/reorder`), apart from the form.
 *
 * Closing with unsaved changes asks first; declining rolls the record back (a new one is dropped).
 */
export default class StorefrontProductCategorySheetComponent extends Component {
    @service store;
    @service intl;
    @service fetch;
    @service currentUser;
    @service notifications;
    @service modalsManager;
    @service abilities;
    @tracked iconUploading = false;
    /** The own products' ids in the order set here, until the sheet closes; null: the category's saved order. */
    @tracked productOrder = null;
    @tracked draggingId = null;
    @tracked dropTarget = null;

    constructor() {
        super(...arguments);
        this.loadProducts.perform();
    }

    get category() {
        return this.args.category;
    }

    get title() {
        if (this.args.isNew) {
            return this.category?.name || this.intl.t('storefront.products.canvas.new-category');
        }

        return this.category?.name;
    }

    get depth() {
        const parentId = this.category?.parent_uuid;

        if (!parentId) {
            return 0;
        }

        const row = flattenCategoryTree(this.args.categories).find((candidate) => get(candidate.category, 'id') === parentId);

        return row ? row.depth + 1 : 0;
    }

    /** "Category · top level · 7 products", or "under Drinks › Coffee". */
    get meta() {
        const parent = this.category?.parent_uuid ? this.args.categories?.find?.((category) => category.id === this.category.parent_uuid) : null;
        const where = parent ? this.intl.t('storefront.products.canvas.under', { path: categoryPath(this.args.categories, parent) }) : this.intl.t('storefront.products.canvas.top-level');

        if (this.args.isNew) {
            return this.intl.t('storefront.products.canvas.category-sheet-new-meta', { where });
        }

        return this.intl.t('storefront.products.canvas.category-sheet-meta', { where, products: this.products.length });
    }

    get parentOptions() {
        return [
            { value: '', label: this.intl.t('storefront.products.canvas.no-parent') },
            ...parentCategoryOptions(this.args.categories, this.args.isNew ? null : this.category).map((row) => ({ value: get(row.category, 'id'), label: row.path })),
        ];
    }

    get canEdit() {
        return this.abilities.can(this.args.isNew ? 'storefront create product-category' : 'storefront update product-category');
    }

    get moreItems() {
        const can = (permission) => this.abilities.can(permission);
        const items = [];

        if (this.depth < MAX_CATEGORY_DEPTH - 1) {
            items.push({
                label: this.intl.t('storefront.products.sidebar.new-subcategory'),
                action: () => this.leaveThen(() => this.args.onCreateSubcategory?.(this.category)),
                disabled: !can('storefront create product-category'),
            });
        }

        items.push({
            label: this.intl.t('storefront.products.canvas.delete-category'),
            action: () => this.args.onDelete?.(this.category),
            disabled: !can('storefront delete product-category'),
        });

        return items;
    }

    /** The category's products, as the app lists them; none for a new category. */
    @task *loadProducts() {
        if (this.args.isNew || !this.category?.id) {
            return [];
        }

        try {
            const products = yield this.store.query('product', {
                store_uuid: this.currentUser.getOption('activeStorefront'),
                category: this.category.id,
                limit: 100,
            });

            return products.toArray();
        } catch {
            return [];
        }
    }

    /** The category's own products first, in its app order (`meta.product_order`), then the rest as the API lists them. */
    get products() {
        const products = this.loadProducts.last?.value ?? [];
        const order = this.productOrder ?? get(this.category ?? {}, 'meta.product_order') ?? [];
        const ownId = this.category?.id;
        const rank = (product) => {
            const at = Array.isArray(order) ? order.indexOf(product.id) : -1;

            if (get(product, 'category_uuid') !== ownId) {
                return Number.MAX_SAFE_INTEGER;
            }

            return at === -1 ? Number.MAX_SAFE_INTEGER - 1 : at;
        };

        return products
            .map((product, index) => ({ product, index, rank: rank(product) }))
            .sort((a, b) => a.rank - b.rank || a.index - b.index)
            .map((entry) => entry.product);
    }

    get canReorder() {
        return !this.args.isNew && this.abilities.can('storefront update product-category');
    }

    get productRows() {
        const ownId = this.category?.id;

        return this.products.map((product) => {
            const category = get(product, 'category');
            const categoryId = get(product, 'category_uuid');
            const sub = [get(product, 'sku'), categoryId && categoryId !== ownId && category ? get(category, 'name') : null].filter(Boolean).join(' · ');

            return {
                id: product.id,
                product,
                sub,
                isOwn: categoryId === ownId,
                isDragging: this.draggingId === product.id,
                isDropTarget: this.dropTarget === product.id,
                isDraft: get(product, 'status') === 'draft',
                price: get(product, 'is_on_sale') && get(product, 'sale_price') ? get(product, 'sale_price') : get(product, 'price'),
            };
        });
    }

    get isDirty() {
        const category = this.category;

        if (!category) {
            return false;
        }

        if (category.isNew) {
            return Boolean(String(category.name ?? '').trim() || String(category.description ?? '').trim() || category.icon_file_uuid);
        }

        return category.hasDirtyAttributes;
    }

    @action setName(event) {
        this.category.name = event.target.value;
    }

    @action setDescription(event) {
        this.category.description = event.target.value;
    }

    /** The parent and its id together: the serializer writes the parent's id when one is set. */
    @action setParent(event) {
        const value = event.target.value;
        const parent = value ? (this.args.categories ?? []).find((category) => category.id === value) : null;

        this.category.setProperties({ parent_uuid: parent ? value : null, parent });
    }

    @action uploadIcon(file) {
        const category = this.category;
        this.iconUploading = true;

        this.fetch.uploadFile.perform(
            file,
            {
                path: `uploads/${category.company_uuid}/product-category-icon/${dasherize(category.name || this.currentUser.companyId)}`,
                subject_uuid: category.id,
                subject_type: 'category',
                type: 'category_icon',
            },
            (uploadedFile) => {
                category.setProperties({ icon_file_uuid: uploadedFile.id, icon_url: uploadedFile.url });
                this.iconUploading = false;
            },
            () => {
                this.iconUploading = false;
            }
        );
    }

    @action removeIcon() {
        this.category.setProperties({ icon_file_uuid: null, icon_url: null });
    }

    @task *save() {
        const category = this.category;
        const isNew = category.isNew;

        if (!String(category.name ?? '').trim()) {
            return this.notifications.warning(this.intl.t('storefront.products.canvas.category-name-required'));
        }

        try {
            yield category.save();
        } catch (error) {
            // A parent the server refuses (too deep, another store's) is said, and the sheet stays open.
            return this.notifications.serverError(error);
        }

        this.notifications.success(this.intl.t(isNew ? 'storefront.products.index.product-category-created-success' : 'storefront.products.index.category.category-changes-saved-success'));

        return this.args.onSaved?.(category, { isNew });
    }

    rollback() {
        const category = this.category;

        if (!category || category.isDestroyed || category.isDeleted) {
            return;
        }

        // A new record rolls back to nothing, which also takes it out of the store.
        category.rollbackAttributes();
    }

    @action discard() {
        if (this.category?.isNew) {
            this.category.setProperties({ name: '', description: '', parent_uuid: null, parent: null, icon_file_uuid: null, icon_url: null });
            return;
        }

        this.rollback();
    }

    /** Leaves the sheet, asking first when there are unsaved changes. */
    leaveThen(next) {
        const go = () => {
            this.rollback();
            return next();
        };

        if (!this.isDirty) {
            return go();
        }

        return this.modalsManager.confirm({
            title: this.intl.t('storefront.products.canvas.category-unsaved-title'),
            body: this.intl.t('storefront.products.canvas.category-unsaved-body'),
            acceptButtonText: this.intl.t('storefront.settings.save-bar.discard'),
            confirm: (modal) => {
                modal.done();
                return go();
            },
        });
    }

    @action close() {
        if (this.save.isRunning) {
            return;
        }

        return this.leaveThen(() => this.args.onClose?.());
    }

    get ownProductIds() {
        const ownId = this.category?.id;

        return this.products.filter((product) => get(product, 'category_uuid') === ownId).map((product) => product.id);
    }

    @action startDrag(row, event) {
        if (!this.canReorder || !row.isOwn) {
            return event.preventDefault();
        }

        this.draggingId = row.product.id;
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', row.product.id);
    }

    @action dragOver(row, event) {
        if (!this.draggingId || !row.isOwn) {
            return;
        }

        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        this.dropTarget = row.product.id;
    }

    @action endDrag() {
        this.draggingId = null;
        this.dropTarget = null;
    }

    @action drop(row, event) {
        event.preventDefault();
        const from = this.draggingId;
        this.endDrag();

        if (from && row.isOwn && from !== row.product.id) {
            this.moveProduct(from, this.ownProductIds.indexOf(row.product.id));
        }
    }

    /** Alt+↑ / Alt+↓ on a row's grip moves it a place. */
    @action moveByKey(row, event) {
        const step = { ArrowUp: -1, ArrowDown: 1 }[event.key];

        if (!step || !event.altKey || !this.canReorder || !row.isOwn) {
            return;
        }

        event.preventDefault();
        const ids = this.ownProductIds;
        const to = ids.indexOf(row.product.id) + step;

        if (to >= 0 && to < ids.length) {
            this.moveProduct(row.product.id, to);
        }
    }

    moveProduct(id, to) {
        const ids = this.ownProductIds.filter((candidate) => candidate !== id);
        ids.splice(to, 0, id);
        this.saveProductOrder.perform(ids);
    }

    /** Saves the order at once; a refusal puts the list back as it was. */
    @task({ enqueue: true }) *saveProductOrder(ids) {
        const previous = this.productOrder;
        this.productOrder = ids;

        try {
            const response = yield this.fetch.post('products/reorder', { category: this.category.id, products: ids }, { namespace: 'storefront/int/v1' });
            const meta = { ...(get(this.category, 'meta') ?? {}), product_order: response?.products ?? ids };

            // The saved order becomes the record's own, without marking the category as edited.
            this.store.push({ data: { id: this.category.id, type: 'category', attributes: { meta } } });
        } catch (error) {
            this.productOrder = previous;
            this.notifications.serverError(error);
        }
    }

    @action newProductHere() {
        return this.leaveThen(() => this.args.onNewProduct?.(this.category));
    }
}
