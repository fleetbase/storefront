import Controller from '@ember/controller';
import { tracked } from '@glimmer/tracking';
import { inject as service } from '@ember/service';
import { action } from '@ember/object';
import { isBlank } from '@ember/utils';
import { task, timeout } from 'ember-concurrency';
import { formatDistanceToNow } from 'date-fns';
import { shellState } from '@fleetbase/ember-ui/services/shell';
import { catalogHoursSummary, catalogOutOfStockCount, catalogServedBy } from '../../utils/catalog-summary';

/** The user option that remembers Cards or Table. */
export const CATALOGS_VIEW_OPTION = 'storefront-catalogs-view';

export default class CatalogsIndexController extends Controller {
    @service store;
    @service intl;
    @service storefront;
    @service modalsManager;
    @service storefrontFormSheet;
    @service notifications;
    @service crud;
    @service hostRouter;
    @service currentUser;
    queryParams = ['query', 'view'];

    @tracked query;
    /** Table (C2) or Cards; from ?view=, else the user's last choice. */
    @tracked view = 'table';

    get isCanvas() {
        return shellState.isCanvas;
    }

    get isTableView() {
        return this.view !== 'cards';
    }

    get views() {
        return [
            { id: 'cards', label: this.intl.t('storefront.catalogs.index.view-cards') },
            { id: 'table', label: this.intl.t('storefront.catalogs.index.view-table') },
        ];
    }

    @action setView(view) {
        this.view = view;
        this.currentUser.setOption(CATALOGS_VIEW_OPTION, view);
    }

    /** The stored view, unless the link named one. */
    restoreView(fromUrl) {
        const stored = this.currentUser.getOption(CATALOGS_VIEW_OPTION);

        if (!fromUrl && (stored === 'cards' || stored === 'table')) {
            this.view = stored;
        }
    }

    /**
     * Debounced search; updates the `query` param the route refreshes on.
     */
    @task({ restartable: true }) *search({ target: { value } }) {
        if (isBlank(value)) {
            this.query = null;
            return;
        }

        yield timeout(250);
        this.query = value;
    }
    @tracked statusOptions = ['draft', 'published'];
    @tracked statusTab = 'all';

    get catalogs() {
        return this.model?.toArray?.() ?? Array.from(this.model ?? []);
    }

    get statusTabs() {
        const catalogs = this.catalogs;

        return [
            { id: 'all', label: this.intl.t('storefront.common.all'), count: catalogs.length },
            { id: 'published', label: this.intl.t('storefront.products.statuses.published'), count: catalogs.filter((catalog) => catalog.status === 'published').length },
            { id: 'draft', label: this.intl.t('storefront.products.statuses.draft'), count: catalogs.filter((catalog) => catalog.status !== 'published').length },
        ].map((tab) => ({ ...tab, isActive: tab.id === this.statusTab }));
    }

    @tracked sort = 'name';

    get sortOptions() {
        return [
            { value: 'name', label: this.intl.t('storefront.catalogs.index.sort.name') },
            { value: 'updated', label: this.intl.t('storefront.catalogs.index.sort.updated') },
        ].map((option) => ({ ...option, isActive: option.value === this.sort }));
    }

    get sortLabel() {
        const active = this.sortOptions.find((option) => option.isActive) ?? this.sortOptions[0];

        return this.intl.t('storefront.products.sort.label', { sort: active.label });
    }

    @action setSort(value) {
        this.sort = value;
    }

    get visibleCatalogs() {
        let catalogs = this.catalogs;

        switch (this.statusTab) {
            case 'published':
                catalogs = catalogs.filter((catalog) => catalog.status === 'published');
                break;
            case 'draft':
                catalogs = catalogs.filter((catalog) => catalog.status !== 'published');
                break;
        }

        const byName = (a, b) => String(a.name ?? '').localeCompare(String(b.name ?? ''));
        const byUpdated = (a, b) => new Date(b.updated_at ?? 0) - new Date(a.updated_at ?? 0);

        return [...catalogs].sort(this.sort === 'updated' ? byUpdated : byName);
    }

    /** The table's rows: each catalog with what its columns show. */
    get rows() {
        return this.visibleCatalogs.map((catalog) => ({
            catalog,
            id: catalog.id,
            name: catalog.name,
            description: catalog.description,
            status: catalog.status ?? 'draft',
            categoriesCount: catalog.categories?.length ?? 0,
            productsCount: catalog.productsCount,
            outOfStockCount: catalogOutOfStockCount(catalog),
            hours: catalogHoursSummary(catalog.hours, this.intl),
            servedBy: catalogServedBy(catalog),
            updatedAgo: catalog.updated_at ? formatDistanceToNow(catalog.updated_at, { addSuffix: true }) : null,
        }));
    }

    get columns() {
        const t = (key) => this.intl.t(`storefront.catalogs.index.columns.${key}`);
        const text = (id, valuePath, extra = {}) => ({ id, label: t(id), valuePath, cellComponent: 'storefront/promotion/text-cell', resizable: true, ...extra });

        return [
            { id: 'catalog', label: t('catalog'), valuePath: 'name', width: '24%', cellComponent: 'storefront/catalog/name-cell', action: this.editCatalog, resizable: true },
            { id: 'status', label: t('status'), valuePath: 'status', width: '9%', cellComponent: 'storefront/catalog/status-cell', resizable: true },
            text('categories', 'categoriesCount', { width: '8%', cellClassNames: 'storefront-promo-table__number' }),
            text('products', 'productsCount', { width: '8%', cellClassNames: 'storefront-promo-table__number' }),
            { id: 'out-of-stock', label: t('out-of-stock'), valuePath: 'outOfStockCount', width: '9%', cellComponent: 'storefront/catalog/stock-cell', resizable: true },
            text('hours', 'hours', { width: '15%' }),
            text('served-by', 'servedBy', { width: '15%', emptyText: this.intl.t('storefront.catalogs.summary.store-only') }),
            text('updated', 'updatedAgo', { width: '10%', muted: true }),
            {
                id: 'row-actions',
                label: '',
                cellComponent: 'table/cell/dropdown',
                ddButtonText: false,
                ddButtonIcon: 'ellipsis-h',
                ddButtonIconPrefix: 'fas',
                ddMenuLabel: this.intl.t('storefront.common.actions'),
                cellClassNames: 'overflow-visible',
                wrapperClass: 'flex items-center justify-end mx-2',
                sticky: 'right',
                width: 52,
                actions: [
                    { id: 'edit', label: this.intl.t('storefront.common.edit'), fn: (row) => this.editCatalog(row.catalog), permission: 'storefront update catalog' },
                    ...this.cardActions.map((item) =>
                        item.separator
                            ? item
                            : {
                                  id: item.id,
                                  label: item.label,
                                  fn: (row) => item.fn(row.catalog),
                                  isVisible: item.isVisible ? (row) => item.isVisible(row.catalog) : undefined,
                                  class: item.class,
                              }
                    ),
                ],
            },
        ];
    }

    @action selectStatusTab(tab) {
        this.statusTab = tab.id ?? tab;
    }

    @action createCatalog() {
        const catalog = this.store.createRecord('catalog', {
            store_uuid: this.storefront.activeStore.id,
            status: 'draft',
        });

        this.storefrontFormSheet.show('modals/create-catalog', {
            title: this.intl.t('storefront.catalogs.index.create-catalog'),
            acceptButtonText: this.intl.t('storefront.catalogs.editor.create-and-open'),
            acceptButtonIcon: 'arrow-right',
            statusOptions: this.statusOptions,
            catalog,
            confirm: async (modal) => {
                modal.startLoading();

                try {
                    await catalog.save();
                    this.notifications.success(this.intl.t('storefront.catalogs.editor.created'));
                    modal.done();
                    return this.editCatalog(catalog);
                } catch (error) {
                    modal.stopLoading();
                    this.notifications.serverError(error);
                }
            },
            decline: (modal) => {
                catalog.destroyRecord();
                modal.done();
            },
        });
    }

    @action editCatalog(catalog) {
        catalog = catalog?.catalog ?? catalog;

        return this.hostRouter.transitionTo('console.storefront.catalogs.index.edit', catalog.public_id ?? catalog.id);
    }

    /** Row actions behind the card's menu; the board lists duplicate, assign, publish/unpublish and delete. */
    get cardActions() {
        return [
            { id: 'duplicate', label: this.intl.t('storefront.catalogs.editor.duplicate'), icon: 'copy', fn: this.duplicateCatalog },
            { id: 'assign', label: this.intl.t('storefront.catalogs.card.assign'), icon: 'store', fn: this.assignCatalog },
            {
                id: 'publish',
                label: this.intl.t('storefront.catalogs.card.publish'),
                icon: 'upload',
                fn: this.publishCatalog,
                isVisible: (catalog) => catalog.status !== 'published',
            },
            {
                id: 'unpublish',
                label: this.intl.t('storefront.catalogs.card.unpublish'),
                icon: 'eye-slash',
                fn: this.unpublishCatalog,
                isVisible: (catalog) => catalog.status === 'published',
            },
            { separator: true },
            { id: 'delete', label: this.intl.t('storefront.common.delete'), icon: 'trash', class: 'storefront-menu-item--danger', fn: this.deleteCatalog },
        ];
    }

    /** A draft copy with the same categories and products, opened in the editor. */
    @action async duplicateCatalog(catalog) {
        const copy = this.store.createRecord('catalog', {
            store_uuid: catalog.store_uuid,
            name: `${catalog.name} (copy)`,
            description: catalog.description,
            status: 'draft',
        });

        try {
            const categories = (await catalog.categories)?.toArray?.() ?? [];
            categories.forEach((category) => {
                const clone = this.store.createRecord('catalog-category', { name: category.name, for: 'storefront_catalog', order: category.order });
                (category.products?.toArray?.() ?? []).forEach((product) => clone.products.pushObject(product));
                copy.categories.pushObject(clone);
            });

            await copy.save();
            this.notifications.success(this.intl.t('storefront.catalogs.editor.duplicated'));

            return this.editCatalog(copy);
        } catch (error) {
            this.notifications.serverError(error);
        }
    }

    @action assignCatalog(catalog) {
        return this.hostRouter.transitionTo('console.storefront.catalogs.index.edit', catalog.public_id ?? catalog.id, { queryParams: { section: 'served-by' } });
    }

    @action publishCatalog(catalog) {
        return this.setCatalogStatus(catalog, 'published');
    }

    @action unpublishCatalog(catalog) {
        return this.setCatalogStatus(catalog, 'draft');
    }

    async setCatalogStatus(catalog, status) {
        const previous = catalog.status;
        catalog.set('status', status);

        try {
            await catalog.save();
            this.notifications.success(this.intl.t(status === 'published' ? 'storefront.catalogs.card.published' : 'storefront.catalogs.card.unpublished'));
        } catch (error) {
            catalog.set('status', previous);
            this.notifications.serverError(error);
        }
    }

    @action deleteCatalog(catalog) {
        this.crud.delete(catalog, {
            onSuccess: () => {
                return this.hostRouter.refresh();
            },
        });
    }
}
