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

    get products() {
        return this.loadProducts.last?.value ?? [];
    }

    get productRows() {
        const ownId = this.category?.id;

        return this.products.map((product) => {
            const category = get(product, 'category');
            const categoryId = get(product, 'category_uuid');
            const sub = [get(product, 'sku'), categoryId && categoryId !== ownId && category ? get(category, 'name') : null].filter(Boolean).join(' · ');

            return {
                product,
                sub,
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

    @action newProductHere() {
        return this.leaveThen(() => this.args.onNewProduct?.(this.category));
    }
}
