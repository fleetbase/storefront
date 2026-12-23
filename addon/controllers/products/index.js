import BaseController from '@fleetbase/storefront-engine/controllers/base-controller';
import { inject as controller } from '@ember/controller';
import { tracked } from '@glimmer/tracking';
import { inject as service } from '@ember/service';
import { action } from '@ember/object';
import { alias } from '@ember/object/computed';
import { dasherize } from '@ember/string';
import { isBlank } from '@ember/utils';
import { timeout, task } from 'ember-concurrency';
import { categoryAndDescendantIds, categoryPath } from '../../utils/category-tree';
import { shellState } from '@fleetbase/ember-ui/services/shell';

/** The per-user option that remembers Table or Grid. */
const VIEW_OPTION = 'storefront-products-view';

export default class ProductsIndexController extends BaseController {
    @controller('products.index.index') productsIndexIndexController;
    @controller('products.index.category') productsIndexCategoryController;
    @service store;
    @service modalsManager;
    @service currentUser;
    @service notifications;
    @service fetch;
    @service hostRouter;
    @service storefront;
    @service intl;
    @service abilities;

    /**
     * the current storefront store session.
     *
     * @memberof ProductsIndexController
     */
    @alias('storefront.activeStore') activeStore;

    /**
     * The current category.
     *
     * @var {CategoryModel}
     */
    @tracked category;
    /** Grid or list (Table), kept in the URL (`?view=list`) so a reload or a link keeps the view, and remembered per user. */
    queryParams = [{ viewMode: 'view' }];
    @tracked viewMode = 'grid';
    @tracked summary = null;
    @tracked activeGroup = null;
    @tracked selected = [];

    groupFilters = {
        'out-of-stock': { stock: 'out' },
        'low-stock': { stock: 'low' },
        drafts: { status: 'draft' },
        recommended: { recommended: true },
        'on-sale': { on_sale: true },
        uncategorized: { uncategorized: true },
    };

    filterKeys = ['status', 'available', 'stock', 'on_sale', 'recommended', 'uncategorized'];

    /**
     * The products summary: store-wide counts, and with a category open, `scope` counting that
     * category and everything under it.
     */
    @task({ restartable: true }) *loadSummary() {
        const params = { store_uuid: this.currentUser.getOption('activeStorefront') };

        if (this.category?.id) {
            params.category = this.category.id;
        }

        try {
            this.summary = yield this.fetch.get('products/summary', params, { namespace: 'storefront/int/v1' });
        } catch {
            this.summary = null;
        }
    }

    /** The counts the status tabs and stock filters show: the open category's, else the store's. */
    get scopeSummary() {
        if (this.category) {
            // Until the API answers with `scope`, the category's own total still counts All.
            return this.summary?.scope ?? (this.summary ? { total: this.productCount } : null);
        }

        return this.summary;
    }

    /** The stored view, unless the link named one. */
    restoreViewMode(fromUrl) {
        if (fromUrl) {
            return;
        }

        const stored = this.currentUser.getOption(VIEW_OPTION);

        if (stored === 'grid' || stored === 'list') {
            this.viewMode = stored;
        }
    }

    get categoryCounts() {
        return this.summary?.by_category ?? {};
    }

    /** The header's meta line: products and categories in this store, or the open category's place and products. */
    get headerMeta() {
        if (this.category) {
            const ids = categoryAndDescendantIds(this.productCategories, this.category);
            const products = [...ids].reduce((sum, id) => sum + Number(this.categoryCounts[id] ?? 0), 0);

            return this.intl.t('storefront.products.index.category-meta', { path: categoryPath(this.productCategories, this.category), products });
        }

        const categories = this.model?.length ?? Object.keys(this.categoryCounts).length;

        // Before the first list response there is no product count to claim, only the categories.
        if (!this.summary) {
            return this.intl.t('storefront.products.index.summary-categories', { categories });
        }

        return this.intl.t('storefront.products.index.summary', { products: this.summary.total ?? 0, categories });
    }

    get statusTab() {
        const controller = this.activeProductsController;

        if (this.activeGroup) {
            return null;
        }

        if (controller?.status === 'published') return 'published';
        if (controller?.status === 'draft') return 'draft';
        if (controller?.on_sale) return 'on-sale';

        return 'all';
    }

    get statusTabs() {
        const summary = this.scopeSummary ?? {};

        return [
            { id: 'all', label: this.intl.t('storefront.common.all'), count: summary.total },
            { id: 'published', label: this.intl.t('storefront.products.statuses.published'), count: summary.published },
            { id: 'draft', label: this.intl.t('storefront.products.statuses.draft'), count: summary.draft },
            { id: 'on-sale', label: this.intl.t('storefront.products.groups.on-sale'), count: summary.on_sale },
        ].map((tab) => ({ ...tab, isActive: tab.id === this.statusTab }));
    }

    sortChoices = [
        { value: '-updated_at', key: 'storefront.products.sort.recently-updated' },
        { value: '-created_at', key: 'storefront.products.sort.newest' },
        { value: 'name', key: 'storefront.products.sort.name' },
        { value: 'price', key: 'storefront.products.sort.price-low' },
        { value: '-price', key: 'storefront.products.sort.price-high' },
    ];

    get sortOptions() {
        const current = this.activeProductsController?.sort || '-updated_at';

        return this.sortChoices.map((choice) => ({ ...choice, label: this.intl.t(choice.key), isActive: choice.value === current }));
    }

    get sortLabel() {
        const active = this.sortOptions.find((option) => option.isActive) ?? this.sortOptions[0];

        return this.intl.t('storefront.products.sort.label', { sort: active.label });
    }

    /** S3: on the canvas the page has a pill, a filter panel and a card instead of its header and sidebar. */
    get isCanvas() {
        return shellState.isCanvas;
    }

    /** The products in view: the open category and those under it, else the store's. */
    get productCount() {
        if (this.category) {
            const ids = categoryAndDescendantIds(this.productCategories, this.category);
            return [...ids].reduce((sum, id) => sum + Number(this.categoryCounts[id] ?? 0), 0);
        }

        if (this.activeGroup) {
            const key = { 'out-of-stock': 'out_of_stock', 'low-stock': 'low_stock', drafts: 'draft', recommended: 'recommended', 'on-sale': 'on_sale', uncategorized: 'uncategorized' }[
                this.activeGroup
            ];
            return Number(this.summary?.[key] ?? 0);
        }

        return this.summary?.total ?? 0;
    }

    get canvasSortItems() {
        return this.sortOptions.map((option) => ({ label: option.label, checked: option.isActive, action: () => this.setSort(option.value) }));
    }

    /** What the classic header's buttons did: add-ons, import, and the open category's edit and delete. */
    get canvasMoreItems() {
        const can = (permission) => this.abilities.can(permission);
        const items = [
            { label: this.intl.t('storefront.products.index.manage-addons'), action: this.manageAddons, disabled: !can('storefront list product-addon') },
            { label: this.intl.t('storefront.common.import'), action: this.importProducts, disabled: !can('storefront import product') },
        ];

        if (this.category) {
            items.push(
                { label: this.intl.t('storefront.products.index.edit-category'), action: () => this.editCategory(this.category), disabled: !can('storefront update product-category') },
                { label: this.intl.t('storefront.products.index.delete-category'), action: () => this.deleteCategory(this.category), disabled: !can('storefront delete product-category') }
            );
        }

        return items;
    }

    /** E1: the filter row's stock chips, counted in the open category (or the store). */
    get stockFilters() {
        const summary = this.scopeSummary ?? {};
        const stock = this.activeProductsController?.stock ?? null;

        return [
            { id: 'low', tone: 'warning', label: this.intl.t('storefront.products.canvas.stock-low', { count: Number(summary.low_stock ?? 0) }), isActive: stock === 'low' },
            { id: 'out', tone: 'danger', label: this.intl.t('storefront.products.canvas.stock-out', { count: Number(summary.out_of_stock ?? 0) }), isActive: stock === 'out' },
        ];
    }

    /** A stock chip toggles its filter in the list on screen; the category and status tab stay. */
    @action toggleStockFilter(filter) {
        const controller = this.activeProductsController;

        if (!controller) {
            return;
        }

        if (this.activeGroup === 'low-stock' || this.activeGroup === 'out-of-stock') {
            this.activeGroup = null;
        }

        controller.stock = filter.isActive ? null : filter.id;
        controller.page = 1;
    }

    /** The open category's meta line: "Category · top level · 7 published, 2 drafts". */
    get categoryMeta() {
        if (!this.category) {
            return this.intl.t('storefront.products.canvas.all-meta', { categories: this.productCategories.length });
        }

        const path = categoryPath(this.productCategories, this.category);
        const scope = this.summary?.scope;
        const where = path.includes('›') ? path.split(' › ').slice(0, -1).join(' › ') : this.intl.t('storefront.products.canvas.top-level');

        if (!scope) {
            return this.intl.t('storefront.products.canvas.category-meta-short', { where });
        }

        return this.intl.t('storefront.products.canvas.category-meta', { where, published: Number(scope.published ?? 0), drafts: Number(scope.draft ?? 0) });
    }

    /** The window's heading: the open category, the smart group, or All products. */
    get listTitle() {
        if (this.category) {
            return this.category.name;
        }

        if (this.activeGroup) {
            return this.intl.t(`storefront.products.groups.${this.activeGroup}`);
        }

        return this.intl.t('storefront.products.sidebar.all-products');
    }

    /** The search box's placeholder names what it searches. */
    get searchPlaceholder() {
        if (this.category) {
            return this.intl.t('storefront.products.canvas.search-in', { name: this.category.name });
        }

        return this.intl.t('storefront.products.canvas.search');
    }

    /** No results: search every product for the same words. */
    @action searchAllProducts() {
        const query = this.query;
        this.category = null;
        this.activeGroup = null;
        this.applyFilters({});

        return this.transitionToRoute('products.index', { queryParams: { query } });
    }

    @action clearSearch() {
        const controller = this.activeProductsController;

        if (controller) {
            controller.query = null;
            controller.page = 1;
        }
    }

    /** The category sheet (E6): editing a category, or a new one, over the list. */
    @tracked categorySheet = null;

    @action editCategory(category) {
        if (!this.isCanvas) {
            return this.productsIndexCategoryController.editCategory(category);
        }

        this.categorySheet = { category, isNew: false };
    }

    @action deleteCategory(category = this.category) {
        if (!category) {
            return;
        }

        this.modalsManager.confirm({
            title: this.intl.t('storefront.products.canvas.delete-category-title', { name: category.name }),
            body: this.intl.t('storefront.products.index.category.body'),
            acceptButtonScheme: 'danger',
            acceptButtonIcon: 'trash',
            confirm: async (modal) => {
                modal.startLoading();

                const wasOpen = this.category?.id === category.id;

                try {
                    await category.destroyRecord();
                    modal.done();
                    this.categorySheet = null;

                    if (wasOpen) {
                        this.category = null;
                        return this.transitionToRoute('products.index');
                    }

                    return this.hostRouter.refresh();
                } catch (error) {
                    modal.stopLoading();
                    this.notifications.serverError(error);
                }
            },
        });
    }

    @action closeCategorySheet() {
        this.categorySheet = null;
    }

    /** After the sheet saves: the tree and counts reload; a new category opens. */
    @action categorySaved(category, { isNew } = {}) {
        this.categorySheet = null;

        if (isNew && category?.slug) {
            this.category = category;
            return this.transitionToRoute('products.index.category', category.slug);
        }

        return this.hostRouter.refresh();
    }

    /** "+ New product here" from a category's menu or its sheet. */
    @action createProductIn(category) {
        this.categorySheet = null;

        if (category?.slug) {
            return this.transitionToRoute('products.index.category.new', category.slug);
        }

        return this.createNewProduct();
    }

    @action setSort(value) {
        const controller = this.activeProductsController;

        if (controller) {
            controller.sort = value;
            controller.page = 1;
        }
    }

    /**
     * Adds the selected products to a category of one of the store's catalogs; the
     * catalog is saved the way the editor saves it.
     */
    @action bulkAddToCatalog() {
        const products = [...this.selected];

        if (!products.length) {
            return;
        }

        this.modalsManager.show('modals/add-products-to-catalog', {
            title: this.intl.t('storefront.products.bulk.add-to-catalog-title', { count: products.length }),
            acceptButtonText: this.intl.t('storefront.products.bulk.add-to-catalog'),
            acceptButtonIcon: 'book-open',
            storeId: this.storefront.activeStore?.id,
            catalog: null,
            category: null,
            confirm: async (modal) => {
                const catalog = modal.getOption('catalog');
                const category = modal.getOption('category');

                if (!catalog || !category) {
                    return this.notifications.warning(this.intl.t('storefront.products.bulk.pick-catalog-first'));
                }

                modal.startLoading();

                try {
                    products.forEach((product) => {
                        if (!category.products.includes(product)) {
                            category.products.pushObject(product);
                        }
                    });
                    await catalog.save();
                    this.notifications.success(this.intl.t('storefront.products.bulk.added-to-catalog', { count: products.length, catalog: catalog.name, category: category.name }));
                    this.clearSelection();
                    modal.done();
                } catch (error) {
                    modal.stopLoading();
                    this.notifications.serverError(error);
                }
            },
        });
    }

    get selectedIds() {
        return new Set(this.selected.map((product) => product.id));
    }

    get hasSelection() {
        return this.selected.length > 0;
    }

    applyFilters(filters = {}) {
        const controller = this.activeProductsController;

        if (!controller) {
            return;
        }

        this.filterKeys.forEach((key) => {
            controller[key] = filters[key] ?? null;
        });
        controller.page = 1;
    }

    @action selectStatusTab(tab) {
        const id = tab.id ?? tab;
        // The stock filter is its own chip in the filter row; a status tab keeps it.
        const stock = this.activeProductsController?.stock ?? null;
        this.activeGroup = null;

        switch (id) {
            case 'published':
                return this.applyFilters({ status: 'published', stock });
            case 'draft':
                return this.applyFilters({ status: 'draft', stock });
            case 'on-sale':
                return this.applyFilters({ on_sale: true, stock });
            default:
                return this.applyFilters({ stock });
        }
    }

    @action selectGroup(group) {
        const id = group.id ?? group;

        if (this.category) {
            this.category = null;
            this.transitionToRoute('products.index');
        }

        this.activeGroup = id;
        this.applyFilters(this.groupFilters[id] ?? {});
    }

    @action toggleSelect(product) {
        if (this.selectedIds.has(product.id)) {
            this.selected = this.selected.filter((item) => item.id !== product.id);
        } else {
            this.selected = [...this.selected, product];
        }
    }

    @action clearSelection() {
        this.selected = [];
    }

    async bulkUpdate(changes, successKey) {
        const products = this.selected;

        if (!products.length) {
            return;
        }

        try {
            await Promise.all(
                products.map((product) => {
                    product.setProperties(changes);
                    return product.save();
                })
            );
            this.notifications.success(this.intl.t(successKey, { count: products.length }));
            this.clearSelection();
            return this.hostRouter.refresh();
        } catch (error) {
            this.notifications.serverError(error);
        }
    }

    @action bulkPublish() {
        return this.bulkUpdate({ status: 'published' }, 'storefront.products.bulk.published');
    }

    @action bulkUnpublish() {
        return this.bulkUpdate({ status: 'draft' }, 'storefront.products.bulk.unpublished');
    }

    @action bulkMarkOnSale() {
        return this.bulkUpdate({ is_on_sale: true }, 'storefront.products.bulk.on-sale');
    }

    @action bulkMoveToCategory() {
        const products = this.selected;
        const categories = this.model?.toArray?.() ?? Array.from(this.model ?? []);

        this.modalsManager.show('modals/add-store-to-category', {
            title: this.intl.t('storefront.products.bulk.move-title', { count: products.length }),
            acceptButtonText: this.intl.t('storefront.products.bulk.move'),
            acceptButtonIcon: 'folder-tree',
            categories,
            category: null,
            setCategory: (category) => this.modalsManager.setOption('category', category),
            confirm: async (modal) => {
                const category = modal.getOption('category');

                if (!category) {
                    return this.notifications.warning(this.intl.t('storefront.networks.invitations.pick-a-category'));
                }

                modal.startLoading();

                try {
                    await Promise.all(
                        products.map((product) => {
                            product.setProperties({ category, category_uuid: category.id });
                            return product.save();
                        })
                    );
                    this.notifications.success(this.intl.t('storefront.products.bulk.moved', { count: products.length, category: category.name }));
                    this.clearSelection();
                    modal.done();
                    return this.hostRouter.refresh();
                } catch (error) {
                    modal.stopLoading();
                    this.notifications.serverError(error);
                }
            },
        });
    }

    @action bulkDelete() {
        const products = this.selected;

        this.modalsManager.confirm({
            title: this.intl.t('storefront.products.bulk.delete-title', { count: products.length }),
            body: this.intl.t('storefront.products.index.body-warning'),
            acceptButtonScheme: 'danger',
            acceptButtonIcon: 'trash',
            confirm: async (modal) => {
                modal.startLoading();

                try {
                    await Promise.all(products.map((product) => product.destroyRecord()));
                    this.clearSelection();
                    modal.done();
                    return this.hostRouter.refresh();
                } catch (error) {
                    modal.stopLoading();
                    this.notifications.serverError(error);
                }
            },
        });
    }

    get activeProductsController() {
        return this.category ? this.productsIndexCategoryController : this.productsIndexIndexController;
    }

    get query() {
        return this.activeProductsController?.query;
    }

    @task({ restartable: true }) *search({ target: { value } }) {
        const controller = this.activeProductsController;

        if (!controller) {
            return;
        }

        if (isBlank(value)) {
            controller.query = null;
            return;
        }

        yield timeout(250);

        if (controller.page > 1) {
            controller.page = 1;
        }

        controller.query = value;
    }

    @action setViewMode(viewMode) {
        this.viewMode = viewMode;
        this.currentUser.setOption(VIEW_OPTION, viewMode);
    }

    @action createNewProduct() {
        // Inside a category the product starts in it; from "All products" the form's category select decides.
        if (this.category?.slug) {
            return this.transitionToRoute('products.index.category.new', this.category.slug);
        }

        return this.transitionToRoute('products.index.index.new');
    }

    /**
     * Toggles a dialog which allows user to manage addon categories and options.
     *
     * @memberof ProductsIndexController
     */
    /** Whether the add-ons panel is open. */
    @tracked addonsPanelOpen = false;

    @action manageAddons() {
        this.addonsPanelOpen = true;
    }

    @action closeAddons() {
        this.addonsPanelOpen = false;
    }

    @action viewAllProducts() {
        this.category = null;
        this.activeGroup = null;
        this.applyFilters({});
        this.transitionToRoute('products.index');
    }

    @action switchCategory(category) {
        this.category = category;
        this.activeGroup = null;
        this.transitionToRoute('products.index.category', category.slug);
    }

    /** A subcategory: the new category starts under the given one. */
    @action createProductSubcategory(parent) {
        return this.createNewProductCategory(parent);
    }

    @action createNewProductCategory(parent = null) {
        const parentCategory = parent && typeof parent === 'object' && parent.id && !parent.target ? parent : null;
        const category = this.store.createRecord('category', {
            company_uuid: this.currentUser.companyId,
            owner_uuid: this.currentUser.getOption('activeStorefront'),
            owner_type: 'storefront:store',
            for: 'storefront_product',
            parent_uuid: parentCategory?.id ?? null,
            parent: parentCategory,
        });

        // On the canvas a new category opens in the category sheet (E6), empty.
        if (this.isCanvas) {
            this.categorySheet = { category, isNew: true };
            return;
        }

        this.modalsManager.show('modals/create-product-category', {
            title: parentCategory
                ? this.intl.t('storefront.products.index.create-new-product-subcategory', { parent: parentCategory.name })
                : this.intl.t('storefront.products.index.create-new-product-category'),
            acceptButtonIcon: 'check',
            acceptButtonIconPrefix: 'fas',
            declineButtonIcon: 'times',
            declineButtonIconPrefix: 'fas',
            category,
            // The store's categories, for the parent picker.
            categories: this.productCategories,
            uploadNewPhoto: (file) => {
                this.fetch.uploadFile.perform(
                    file,
                    {
                        path: `uploads/${category.company_uuid}/product-category-icon/${dasherize(category.name ?? this.currentUser.companyId)}`,
                        subject_uuid: category.id,
                        subject_type: `category`,
                        type: `category_icon`,
                    },
                    (uploadedFile) => {
                        category.setProperties({ icon_file_uuid: uploadedFile.id, icon_url: uploadedFile.url });
                    }
                );
            },
            confirm: (modal) => {
                modal.startLoading();

                return category
                    .save()
                    .then(() => {
                        this.notifications.success(this.intl.t('storefront.products.index.product-category-created-success'));
                        return this.hostRouter.refresh();
                    })
                    .catch((error) => {
                        // A parent the server refuses (too deep, another store's) is said, and the form stays open.
                        modal.stopLoading();
                        this.notifications.serverError(error);
                    });
            },
        });
    }

    /** The store's product categories, saved ones only. */
    get productCategories() {
        return (this.model?.toArray?.() ?? Array.from(this.model ?? [])).filter((category) => category && !category.isNew && !category.isDeleted);
    }

    @action importProducts() {
        const checkQueue = () => {
            const uploadQueue = this.modalsManager.getOption('uploadQueue');

            if (uploadQueue.length) {
                this.modalsManager.setOption('acceptButtonDisabled', false);
            } else {
                this.modalsManager.setOption('acceptButtonDisabled', true);
            }
        };

        this.modalsManager.show('modals/import-products', {
            title: this.intl.t('storefront.products.index.import-products-via-spreadsheets'),
            acceptButtonText: this.intl.t('storefront.products.index.start-upload'),
            acceptButtonScheme: 'magic',
            acceptButtonIcon: 'upload',
            acceptButtonDisabled: true,
            isProcessing: false,
            uploadQueue: [],
            selectedCategory: null,
            store: this.activeStore,
            fileQueueColumns: [
                { name: 'Type', valuePath: 'extension', key: 'type' },
                { name: 'File Name', valuePath: 'name', key: 'fileName' },
                { name: 'File Size', valuePath: 'size', key: 'fileSize' },
                { name: 'Upload Date', valuePath: 'blob.lastModifiedDate', key: 'uploadDate' },
                { name: '', valuePath: '', key: 'delete' },
            ],
            acceptedFileTypes: ['application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/csv'],
            queueFile: (file) => {
                const uploadQueue = this.modalsManager.getOption('uploadQueue');

                uploadQueue.pushObject(file);
                checkQueue();
            },
            removeFile: (file) => {
                const { queue } = file;
                const uploadQueue = this.modalsManager.getOption('uploadQueue');

                uploadQueue.removeObject(file);
                queue.remove(file);
                checkQueue();
            },
            confirm: async (modal) => {
                const selectedCategory = this.modalsManager.getOption('selectedCategory');
                const uploadQueue = this.modalsManager.getOption('uploadQueue');
                const uploadedFiles = [];
                const uploadTask = (file) => {
                    return new Promise((resolve) => {
                        this.fetch.uploadFile.perform(
                            file,
                            {
                                path: `uploads/storefront-product-imports/${this.currentUser.companyId}`,
                                type: `storefront_order_import`,
                            },
                            (uploadedFile) => {
                                uploadedFiles.pushObject(uploadedFile);

                                resolve(uploadedFile);
                            }
                        );
                    });
                };

                if (!uploadQueue.length) {
                    return this.notifications.warning(this.intl.t('storefront.products.index.warning-no-file-upload'));
                }

                modal.startLoading();
                modal.setOption('acceptButtonText', 'Uploading...');

                for (let i = 0; i < uploadQueue.length; i++) {
                    const file = uploadQueue.objectAt(i);

                    await uploadTask(file);
                }

                this.modalsManager.setOption('acceptButtonText', 'Processing...');
                this.modalsManager.setOption('isProcessing', true);

                const files = uploadedFiles.map((file) => file.id);
                const results = await this.fetch
                    .post('products/process-imports', { files, category: selectedCategory?.id, store: this.activeStore.id }, { namespace: 'storefront/int/v1' })
                    .catch((error) => {
                        this.notifications.serverError(error);
                    });

                modal.done().then(() => {
                    if (results?.length) {
                        this.notifications.success(this.intl.t('storefront.products.index.import-products-success-message', { resultsLength: results.length }));
                        return this.hostRouter.refresh();
                    }
                });
            },
            decline: (modal) => {
                this.modalsManager.setOption('uploadQueue', []);
                this.fileQueue?.flush();

                modal.done();
            },
        });
    }
}
