import BaseController from '@fleetbase/storefront-engine/controllers/base-controller';
import { tracked, cached } from '@glimmer/tracking';
import { inject as service } from '@ember/service';
import { action, set } from '@ember/object';
import { isBlank } from '@ember/utils';
import { timeout, task } from 'ember-concurrency';
import isModel from '@fleetbase/ember-core/utils/is-model';
import { buildIdentityStub } from '@fleetbase/fleetops-data/utils/identity-stub';
import { formatDistanceToNow } from 'date-fns';
import { getOwner } from '@ember/application';

export default class NetworksIndexNetworkStoresController extends BaseController {
    @service notifications;
    @service intl;
    @service modalsManager;
    @service storefrontFormSheet;
    @service crud;
    @service fetch;
    @service store;
    @service hostRouter;
    @service networkCategories;
    @service shell;
    @service appCache;

    /**
     * Queryable parameters for this controller's model
     *
     * @var {Array}
     * @memberof NetworksIndexNetworkStoresController
     */
    queryParams = this.registeredQueryParams('network-store', ['category', 'status', 'storeQuery']);

    /**
     * The current page of data being viewed
     *
     * @var {Integer}
     * @memberof NetworksIndexNetworkStoresController
     */
    @tracked page = 1;

    /**
     * The maximum number of items to show per page
     *
     * @var {Integer}
     */
    @tracked limit;

    /**
     * The search query
     *
     * @var {String}
     * @memberof NetworksIndexNetworkStoresController
     */
    @tracked storeQuery;

    /**
     * The param to sort the data on, the param with prepended `-` is descending
     *
     * @var {String}
     * @memberof NetworksIndexNetworkStoresController
     */
    @tracked sort;

    /**
     * The param to filter stores by category.
     *
     * @var {String}
     * @memberof NetworksIndexNetworkStoresController
     */
    @tracked category;

    /**
     * The current network.
     *
     * @var {NetworkModel}
     * @memberof NetworksIndexNetworkStoresController
     */
    @tracked network;

    /**
     * The stores loaded.
     *
     * @memberof NetworksIndexNetworkStoresController
     */
    @tracked stores = [];

    /**
     * The category picker component context.
     *
     * @memberof NetworksIndexNetworkStoresController
     */
    @tracked categoryPicker;

    /**
     * The current category model instance.
     *
     * @memberof NetworksIndexNetworkStoresController
     */
    @tracked categoryModel;

    /**
     * Invitations this network has sent, loaded by the route.
     *
     * @var {Array}
     */
    @tracked invitations = [];

    /**
     * Which membership state the table shows: all, online, offline or invited.
     *
     * @var {String}
     */
    @tracked statusTab = 'all';

    /**
     * The table instance, for bulk actions on the selected rows.
     *
     * @var {Object}
     */
    @tracked table;

    /**
     * Whether the invite panel is open and which tab it starts on.
     */
    @tracked isInvitePanelOpen = false;
    @tracked invitePanelTab = 'email';

    get openInvitations() {
        return this.invitations
            .filter((invitation) => ['pending', 'declined', 'expired'].includes(invitation.status))
            .map((invitation) => ({ ...invitation, sentAgo: this.sentAgo(invitation) }));
    }

    get pendingInvitations() {
        return this.openInvitations.filter((invitation) => invitation.status === 'pending');
    }

    get members() {
        const members = this.model?.toArray?.() ?? Array.from(this.model ?? []);
        members.forEach((store) => {
            set(store, 'isSuspended', store.network_status === 'suspended');
            set(store, 'isPendingApproval', store.network_status === 'pending');
            set(store, 'status_label', store.isPendingApproval ? 'awaiting_approval' : store.isSuspended ? 'suspended' : store.online ? 'active' : 'offline');
        });

        return members;
    }

    get activeMembers() {
        return this.members.filter((store) => !store.isSuspended && !store.isPendingApproval && store.online);
    }

    get offlineMembers() {
        return this.members.filter((store) => !store.isSuspended && !store.isPendingApproval && !store.online);
    }

    get pendingMembers() {
        return this.members.filter((store) => store.isPendingApproval);
    }

    get suspendedMembers() {
        return this.members.filter((store) => store.isSuspended);
    }

    get statusTabs() {
        return [
            { id: 'all', label: this.intl.t('storefront.common.all'), count: this.members.length + this.openInvitations.length },
            { id: 'online', label: this.intl.t('storefront.common.active'), count: this.activeMembers.length },
            { id: 'offline', label: this.intl.t('storefront.common.offline'), count: this.offlineMembers.length },
            { id: 'invited', label: this.intl.t('storefront.networks.invitations.invited'), count: this.openInvitations.length },
            { id: 'suspended', label: this.intl.t('storefront.networks.index.network.stores.suspended'), count: this.suspendedMembers.length },
            { id: 'approval', label: this.intl.t('storefront.networks.index.network.stores.awaiting-approval'), count: this.pendingMembers.length },
        ].map((tab) => ({ ...tab, isActive: tab.id === this.statusTab }));
    }

    get visibleStores() {
        switch (this.statusTab) {
            case 'online':
                return this.activeMembers;
            case 'offline':
                return this.offlineMembers;
            case 'suspended':
                return this.suspendedMembers;
            case 'approval':
                return this.pendingMembers;
            case 'invited':
                return this.invitationRows;
            default:
                return [...this.members, ...this.invitationRows];
        }
    }

    /**
     * Open invitations shown as rows of the same table: an invited store is a member in waiting.
     */
    get invitationRows() {
        return this.openInvitations.map((invitation) => ({
            ...invitation,
            isInvitation: true,
            name: invitation.email ?? invitation.store_name ?? this.intl.t('storefront.networks.invitations.via-link'),
            status_label: invitation.status === 'pending' ? 'invited' : invitation.status,
            orders_7d: null,
            share: null,
            currency: null,
            createdAtShort: null,
        }));
    }

    get selectedStores() {
        const table = this.table;

        // The table is torn down and rebuilt between routes; a destroyed one must not be read.
        if (!table || table.isDestroying || table.isDestroyed) {
            return [];
        }

        return (table.selectedRows ?? []).filter((row) => !row.isInvitation);
    }

    get hasSelection() {
        return this.selectedStores.length > 0;
    }

    sentAgo(invitation) {
        const sentAt = invitation.resent_at ?? invitation.created_at;

        return sentAt ? formatDistanceToNow(new Date(sentAt), { addSuffix: true }) : null;
    }

    /**
     * All columns applicable for network stores
     *
     * @var {Array}
     */
    /** The member store open in the store sheet (A), over the table or the map. */
    @tracked activeStore = null;

    /** A member's name opens its sheet over the list; invitations have no store yet. */
    @action viewStoreDetails(row) {
        if (!row || row.isInvitation || !row.public_id) {
            return;
        }

        this.activeStore = row;
    }

    /** The map popover's Manage: switches the console into the store when this organisation runs it, else opens its sheet. */
    @action manageStore(row) {
        const application = getOwner(this).lookup('controller:application');
        const stores = application?.model?.stores;
        const ownStore = (stores?.toArray?.() ?? Array.from(stores ?? [])).find((record) => record.public_id === row?.public_id);

        return ownStore ? application.switchActiveStore?.(ownStore) : this.viewStoreDetails(row);
    }

    @action closeStoreSheet() {
        this.activeStore = null;
    }

    /** The sheet's "Open in network orders". */
    @action openNetworkOrders() {
        this.activeStore = null;
        return this.hostRouter.transitionTo('console.storefront.networks.index.network.orders', this.network.public_id);
    }

    /** `table` or `map` (B: the stores as pins on the canvas backdrop map), kept across visits. */
    @tracked view = this.appCache.get('storefront:network-stores:view', 'table');

    /** The map is a canvas view: it draws on the backdrop map the canvas shares. */
    get isCanvasMap() {
        return this.view === 'map' && Boolean(this.shell?.isCanvas);
    }

    get views() {
        return [
            { id: 'table', label: this.intl.t('storefront.networks.index.network.stores.table-view'), icon: 'table-list', count: this.visibleStores.length },
            { id: 'map', label: this.intl.t('storefront.networks.index.network.stores.map-view'), icon: 'map' },
        ];
    }

    @action setView(view) {
        this.view = view;
        this.appCache.set('storefront:network-stores:view', view);

        if (view === 'map') {
            this.loadLocations.perform();
        }
    }

    /** Each member store's first location with a position, by public id: `{ latlng, address }`. */
    @tracked storeLocations = new Map();

    /**
     * Loads the members' locations for the map. A store's locations are only readable by its own
     * organisation, so another organisation's store has no pin.
     */
    @task({ drop: true }) *loadLocations() {
        const members = this.members.filter((store) => !this.storeLocations.has(store.public_id));
        if (members.length === 0) {
            return;
        }

        const results = yield Promise.all(
            members.map((store) =>
                this.store
                    .query('store-location', { store: store.id, limit: -1 })
                    .then((locations) => [store.public_id, locations?.toArray?.() ?? Array.from(locations ?? [])])
                    .catch(() => [store.public_id, []])
            )
        );

        const next = new Map(this.storeLocations);
        for (const [publicId, locations] of results) {
            const located = locations
                .map((location) => {
                    const place = location.place;
                    const lat = Number(place?.latitude);
                    const lng = Number(place?.longitude);
                    const valid = Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0);

                    return valid ? { latlng: [lat, lng], address: place?.district ?? place?.city ?? place?.street1 ?? location.name ?? null } : null;
                })
                .find(Boolean);
            next.set(publicId, located ?? null);
        }
        this.storeLocations = next;
    }

    /** The visible member stores with a position, as the map's pins. */
    get mappableStores() {
        return this.visibleStores
            .filter((row) => !row.isInvitation && this.storeLocations.get(row.public_id))
            .map((store) => ({ store, ...this.storeLocations.get(store.public_id), currency: store.currency ?? this.network?.currency }));
    }

    /** Members and invitations the map cannot show (no position, not yet a store). */
    get unmappedCount() {
        return this.visibleStores.length - this.mappableStores.length;
    }

    get columns() {
        return [
            {
                id: 'name',
                label: this.intl.t('storefront.networks.index.network.stores.store'),
                valuePath: 'name',
                cellComponent: 'table/cell/identity',
                resourceType: 'store',
                resourcePath: (row) => (row.isInvitation ? buildIdentityStub(row, { type: 'store', nameKey: 'email', icon: 'at' }) : row),
                popover: true,
                action: this.viewStoreDetails,
                width: '160px',
                resizable: true,
                sortable: true,
                filterable: true,
                filterComponent: 'filter/string',
                showOnlineIndicator: true,
                cellClassNames: 'network-store-name-column',
            },
            {
                id: 'category-name',
                label: this.intl.t('storefront.common.category'),
                valuePath: 'category.name',
                cellComponent: 'storefront/network/category-cell',
                categories: this.categories,
                onAssign: this.assignCategoryInline,
                onRemove: this.removeStoreCategory,
                width: '150px',
                resizable: true,
                sortable: false,
                filterable: false,
            },
            {
                id: 'status',
                label: this.intl.t('storefront.common.status'),
                valuePath: 'status_label',
                cellComponent: 'table/cell/status',
                width: '110px',
                sortable: false,
                filterable: false,
                resizable: true,
            },
            {
                id: 'orders-7d',
                label: this.intl.t('storefront.networks.index.network.stores.orders-7d'),
                valuePath: 'orders_7d',
                cellComponent: 'table/cell/base',
                width: '100px',
                sortable: true,
                filterable: false,
                resizable: true,
            },
            {
                id: 'share',
                label: this.intl.t('storefront.networks.index.network.stores.share'),
                valuePath: 'share',
                cellComponent: 'storefront/network/share-cell',
                width: '150px',
                sortable: true,
                filterable: false,
                resizable: true,
            },
            {
                id: 'currency',
                label: this.intl.t('storefront.common.currency'),
                valuePath: 'currency',
                cellComponent: 'table/cell/base',
                width: '100px',
                resizable: true,
                sortable: true,
                filterable: true,
                filterComponent: 'filter/string',
            },
            {
                id: 'created-at-short',
                label: this.intl.t('storefront.networks.index.network.stores.joined'),
                valuePath: 'createdAtShort',
                sortParam: 'created_at',
                width: '100px',
                resizable: true,
                sortable: true,
                filterable: true,
                filterComponent: 'filter/date',
            },
            {
                id: 'row-actions',
                label: '',
                cellComponent: 'table/cell/dropdown',
                ddButtonText: false,
                ddButtonIcon: 'ellipsis-h',
                ddButtonIconPrefix: 'fas',
                ddMenuLabel: 'Store Actions',
                cellClassNames: 'overflow-visible',
                wrapperClass: 'flex items-center justify-end mx-2',
                width: '50px',
                actions: [
                    {
                        id: 'resend-invitation',
                        label: this.intl.t('storefront.networks.invitations.resend'),
                        fn: this.resendInvitation,
                        isVisible: (row) => row.isInvitation && row.status === 'pending',
                    },
                    {
                        id: 'invite-again',
                        label: this.intl.t('storefront.networks.invitations.invite-again'),
                        fn: this.resendInvitation,
                        isVisible: (row) => row.isInvitation && row.status !== 'pending',
                    },
                    {
                        id: 'revoke-invitation',
                        label: this.intl.t('storefront.networks.invitations.revoke'),
                        fn: this.revokeInvitation,
                        isVisible: (row) => row.isInvitation && row.status === 'pending',
                    },
                    {
                        id: 'view-store-details',
                        label: this.intl.t('storefront.networks.index.network.stores.view-store-details'),
                        fn: this.viewStoreDetails,
                        isVisible: (row) => !row.isInvitation,
                    },
                    {
                        id: 'edit-store',
                        label: this.intl.t('storefront.networks.index.network.stores.edit-store'),
                        fn: this.editStore,
                        isVisible: (row) => !row.isInvitation,
                    },
                    {
                        id: 'assign-store-to-category',
                        label: this.intl.t('storefront.networks.index.network.stores.assign-category'),
                        fn: this.assignStoreToCategory,
                        isVisible: (row) => !row.isInvitation,
                    },
                    {
                        id: 'remove-store-category',
                        label: this.intl.t('storefront.networks.index.network.stores.remove-category'),
                        fn: this.removeStoreCategory,
                        isVisible: (row) => !row.isInvitation && row.category,
                    },
                    {
                        separator: true,
                        isVisible: (row) => !row.isInvitation,
                    },
                    {
                        id: 'approve-store',
                        label: this.intl.t('storefront.networks.index.network.stores.approve'),
                        fn: this.approveStore,
                        isVisible: (row) => !row.isInvitation && row.isPendingApproval,
                    },
                    {
                        id: 'reject-store',
                        label: this.intl.t('storefront.networks.index.network.stores.reject'),
                        fn: this.rejectStore,
                        isVisible: (row) => !row.isInvitation && row.isPendingApproval,
                    },
                    {
                        id: 'suspend-store',
                        label: this.intl.t('storefront.networks.index.network.stores.suspend'),
                        fn: this.suspendStore,
                        isVisible: (row) => !row.isInvitation && !row.isSuspended && !row.isPendingApproval,
                    },
                    {
                        id: 'reinstate-store',
                        label: this.intl.t('storefront.networks.index.network.stores.reinstate'),
                        fn: this.reinstateStore,
                        isVisible: (row) => !row.isInvitation && row.isSuspended,
                    },
                    {
                        id: 'remove-store',
                        label: this.intl.t('storefront.networks.index.network.stores.remove-store-from-network'),
                        fn: this.removeStore,
                        isVisible: (row) => !row.isInvitation,
                    },
                ],
                sortable: false,
                filterable: false,
                resizable: false,
                searchable: false,
            },
        ];
    }

    /**
     * The search task.
     *
     * @void
     */
    @task({ restartable: true }) *search({ target: { value } }) {
        // if no query don't search
        if (isBlank(value)) {
            this.storeQuery = null;
            return;
        }

        // timeout for typing
        yield timeout(250);

        // reset page for results
        if (this.page > 1) {
            this.page = 1;
        }

        // update the query param
        this.storeQuery = value;
    }

    /**
     * Suspending hides the store from the network's app and carts without removing it;
     * reinstating brings it back with its category and history intact.
     */
    /**
     * Memberships awaiting approval: approving makes the store an active member,
     * rejecting removes the membership and closes its invitation.
     */
    @action approveStore(store) {
        return this.setMembershipStatus([store], 'approve');
    }

    @action approveSelected() {
        const pending = this.selectedStores.filter((store) => store.isPendingApproval);

        return pending.length ? this.setMembershipStatus(pending, 'approve') : null;
    }

    @action rejectStore(store) {
        this.modalsManager.confirm({
            title: this.intl.t('storefront.networks.index.network.stores.reject-title', { name: store.name }),
            body: this.intl.t('storefront.networks.index.network.stores.reject-body', { networkName: this.network.name }),
            acceptButtonText: this.intl.t('storefront.networks.index.network.stores.reject'),
            acceptButtonType: 'danger',
            acceptButtonIcon: 'ban',
            confirm: async (modal) => {
                modal.startLoading();

                try {
                    await this.setMembershipStatus([store], 'reject');
                    modal.done();
                } catch (error) {
                    modal.stopLoading();
                    this.notifications.serverError(error);
                }
            },
        });
    }

    get hasPendingSelection() {
        return this.selectedStores.some((store) => store.isPendingApproval);
    }

    @action suspendStore(store) {
        return this.suspendStores([store]);
    }

    @action reinstateStore(store) {
        return this.setMembershipStatus([store], 'reinstate');
    }

    @action suspendSelected() {
        return this.suspendStores(this.selectedStores);
    }

    suspendStores(stores) {
        if (!stores.length) {
            return;
        }

        const names = stores.map((store) => store.name).join(', ');

        this.modalsManager.confirm({
            title: this.intl.t('storefront.networks.index.network.stores.suspend-title', { count: stores.length, names }),
            body: this.intl.t('storefront.networks.index.network.stores.suspend-body', { networkName: this.network.name }),
            acceptButtonText: this.intl.t('storefront.networks.index.network.stores.suspend'),
            acceptButtonType: 'danger',
            acceptButtonIcon: 'ban',
            confirm: async (modal) => {
                modal.startLoading();

                try {
                    await this.setMembershipStatus(stores, 'suspend');
                    modal.done();
                } catch (error) {
                    modal.stopLoading();
                    this.notifications.serverError(error);
                }
            },
        });
    }

    async setMembershipStatus(stores, action) {
        await this.fetch.post(`networks/${this.network.id}/${action}-stores`, { stores: stores.map((store) => store.id) }, { namespace: 'storefront/int/v1' });
        this.notifications.success(this.intl.t(`storefront.networks.index.network.stores.${action}-done`, { count: stores.length }));
        this.clearSelection?.();

        return this.hostRouter.refresh();
    }

    @tracked categories = [];
    @tracked filterCategory = null;

    /** The header's meta line: members and open invitations, as the board draws it. */
    get headerMeta() {
        const members = this.intl.t('storefront.networks.overview.members-count', { count: this.members.length });
        const pending = this.intl.t('storefront.networks.invitations.pending-count', { count: this.pendingInvitations.length });

        return `${members} · ${pending}`;
    }

    get filterOptions() {
        return {
            statuses: this.statusTabs,
            categories: this.categories,
        };
    }

    get hasActiveFilters() {
        return this.statusTab !== 'all' || Boolean(this.category);
    }

    @action setCategoryFilter(categoryId) {
        this.category = categoryId || null;
        this.filterCategory = categoryId || null;
    }

    @action clearFilters() {
        this.statusTab = 'all';
        this.category = null;
        this.filterCategory = null;
    }

    /** Inline category change from the Category column; the table reloads after. */
    @action async assignCategoryInline(store, category) {
        try {
            await this.addStoreToCategory(store, category);
            this.notifications.success(this.intl.t('storefront.networks.index.network.stores.network-stores-update'));
            await this.hostRouter.refresh();
        } catch (error) {
            this.notifications.serverError(error);
        }
    }

    /** Client-side "Showing x to y of z" for the stores list, which is not paginated by the API. */
    get showingLabel() {
        const count = this.visibleStores.length;

        return this.intl.t('storefront.networks.index.network.stores.showing', { from: count ? 1 : 0, to: count, total: count });
    }

    @action setCategoryPickerContext(context) {
        this.categoryPicker = context;
    }

    /**
     * Selects a category and assigns its ID to the current category property.
     * If the selected category is null, the category property is set to null.
     *
     * @action
     * @param {CategoryModel|null} selectedCategory - The selected category object containing the ID.
     */
    @action selectCategory(selectedCategory) {
        this.categoryModel = selectedCategory;

        if (selectedCategory) {
            this.category = selectedCategory.id;
        } else {
            this.category = null;
        }
    }

    /**
     * Deletes a specified category and moves all stores inside to the top level.
     * A confirmation modal is displayed before deletion.
     *
     * @action
     * @param {CategoryModel} category - The category object containing the ID to be deleted.
     */
    @action deleteCategory(category) {
        return this.networkCategories.remove(this.network, category, {
            onDeleted: () => {
                this.categories?.removeObject?.(category);
                this.leaveCategory?.();
            },
        });
    }

    /**
     * Displays a confirmation modal to remove a specified store from the network.
     * Allows the user to confirm the removal.
     *
     * @action
     * @param {StoreModel} store - The store object to be removed.
     */
    @action async removeStoreCategory(store) {
        this.modalsManager.confirm({
            title: this.intl.t('storefront.networks.index.network.stores.remove-store-category'),
            body: this.intl.t('storefront.networks.index.network.stores.remove-store-category-body', { storeName: store.name, categoryName: store.category?.get('name') }),
            acceptButtonIcon: 'check',
            acceptButtonIconPrefix: 'fas',
            declineButtonIcon: 'times',
            declineButtonIconPrefix: 'fas',
            confirm: async (modal) => {
                modal.startLoading();

                try {
                    await this.fetch.post(`networks/${this.network.id}/remove-store-category`, { store: store.id }, { namespace: 'storefront/int/v1' });
                    await this.hostRouter.refresh();
                    modal.done();
                } catch (error) {
                    modal.stopLoading();
                    this.notifications.serverError(error);
                }
            },
        });
    }

    /**
     * Displays a modal to assign a store to a category or create a new category.
     * Allows the user to select a category, create a new one, or confirm the assignment.
     *
     * @action
     * @param {StoreModel} store - The store object to be assigned to a category.
     * @param {Object} [options={}] - Additional options for the modal.
     */
    @action assignStoreToCategory(store, options = {}) {
        this.modalsManager.show('modals/add-store-to-category', {
            title: this.intl.t('storefront.networks.index.network.stores.add-store-to-category'),
            acceptButtonText: this.intl.t('storefront.networks.index.network.stores.save-change'),
            acceptButtonIcon: 'save',
            selectedCategory: null,
            network: this.network,
            onSelectCategory: (category) => {
                this.modalsManager.setOption('selectedCategory', category);
            },
            createNewCategory: (networkCategoriesPicker, parentCategory) => {
                this.modalsManager.done();

                return this.createNewCategory(networkCategoriesPicker, parentCategory, {
                    onFinish: () => {
                        return this.assignStoreToCategory(store);
                    },
                });
            },
            confirm: (modal) => {
                modal.startLoading();
                const selectedCategory = this.modalsManager.getOption('selectedCategory');

                if (selectedCategory) {
                    return this.addStoreToCategory(store, selectedCategory).then(() => {
                        this.notifications.success(`${store.name} category was changed to ${selectedCategory.name}`);
                        this.hostRouter.refresh();
                    });
                }

                modal.done();
            },
            ...options,
        });
    }

    /**
     * Sends a POST request to assign a store to a specified category.
     * The category and store IDs are sent in the request body.
     *
     * @action
     * @param {StoreModel} store - The store object containing the ID.
     * @param {CategoryModel} category - The category object containing the ID.
     * @returns {Promise} A promise that resolves when the request is complete.
     */
    @action addStoreToCategory(store, category) {
        return this.fetch.post(
            `networks/${this.network.id}/set-store-category`,
            {
                category: category.id,
                store: store.id,
            },
            { namespace: 'storefront/int/v1' }
        );
    }

    /**
     * Creates a new category with specified attributes and displays a modal for editing.
     * Allows the user to confirm the creation and save the category.
     *
     * @action
     * @param {NetworkCategoryPickerComponent} networkCategoriesPicker - Picker for network categories.
     * @param {ParentCategory} parentCategory - The parent category object, if any.
     * @param {Object} [options={}] - Additional options for the modal.
     * @returns {Promise} A promise that resolves when the category is created.
     */
    @action createNewCategory(networkCategoriesPicker, parentCategory, options = {}) {
        return this.networkCategories.create(this.network, parentCategory, {
            onCreated: (category) => networkCategoriesPicker?.categories?.pushObject?.(category),
            ...options,
        });
    }

    @action editCategory(category, options = {}) {
        return this.networkCategories.edit(this.network, category, options);
    }

    @action async addStores() {
        this.modalsManager.displayLoader();

        const { network } = this;
        const stores = await this.store.findAll('store');
        const members = await network.loadStores();

        return this.modalsManager.done().then(() => {
            this.modalsManager.show('modals/add-stores-to-network', {
                title: this.intl.t('storefront.networks.index.network.stores.add-stores-to-network'),
                acceptButtonIcon: 'check',
                stores,
                members,
                selected: members.toArray(),
                network,
                updateSelected: (selected) => {
                    this.modalsManager.setOption('selected', selected);
                },
                confirm: (modal) => {
                    modal.startLoading();

                    const stores = modal.getOption('selected');
                    const allStores = modal.getOption('stores');
                    const remove = allStores.filter((store) => !stores.includes(store)); // stores to be removed

                    return network.addStores(stores, remove).then(() => {
                        return this.hostRouter.refresh().then(() => {
                            this.notifications.success(this.intl.t('storefront.networks.index.network.stores.network-stores-update'));
                        });
                    });
                },
            });
        });
    }

    /**
     * Displays a confirmation modal to remove a specified store from the network.
     * Allows the user to confirm the removal.
     *
     * @action
     * @param {StoreModel} store - The store object to be removed.
     */
    @action async removeStore(store) {
        this.modalsManager.confirm({
            title: this.intl.t('storefront.networks.index.network.stores.remove-this-store', { storeName: store.name, networkName: this.network.name }),
            body: this.intl.t('storefront.networks.invitations.remove-body'),
            acceptButtonText: this.intl.t('storefront.networks.index.network.stores.remove-store-from-network'),
            acceptButtonScheme: 'danger',
            acceptButtonIcon: 'trash',
            acceptButtonIconPrefix: 'fas',
            declineButtonIcon: 'times',
            declineButtonIconPrefix: 'fas',
            confirm: async (modal) => {
                modal.startLoading();

                try {
                    await this.fetch.post(`networks/${this.network.id}/remove-stores`, { stores: [store.id] }, { namespace: 'storefront/int/v1' });
                    await this.hostRouter.refresh();
                    modal.done();
                } catch (error) {
                    modal.stopLoading();
                    this.notifications.serverError(error);
                }
            },
        });
    }

    /**
     * Displays a modal to edit a specified store's details.
     * Allows the user to make changes and confirm to save them.
     *
     * @action
     * @param {StoreModel} store - The store object to be edited.
     * @param {Object} [options={}] - Additional options for the modal.
     */
    @action editStore(store, options = {}) {
        this.storefrontFormSheet.show('modals/store-form', {
            title: this.intl.t('storefront.networks.index.network.stores.editing-storefront', { storeName: store.name }),
            acceptButtonText: this.intl.t('storefront.networks.index.network.stores.save-change'),
            hideDeclineButton: true,
            store,
            confirm: (modal) => {
                modal.startLoading();

                return store
                    .save()
                    .then(() => {
                        this.notifications.success(`Changes to ${store.name} saved.`);
                    })
                    .catch((error) => {
                        console.error(error);
                        this.notifications.serverError(error);
                    });
            },
            ...options,
        });
    }

    /**
     * Displays a modal to invite stores to the network via shareable link or email invitations.
     * Allows the user to add or remove recipients, toggle the shareable link, and confirm the invitations.
     *
     * @action
     */
    @action invite(network, tab = 'email') {
        if (isModel(network) && network !== this.network) {
            this.network = network;
        }

        this.invitePanelTab = typeof tab === 'string' ? tab : 'email';
        this.isInvitePanelOpen = true;
    }

    @action closeInvitePanel() {
        this.isInvitePanelOpen = false;
    }

    @action selectStatusTab(tab) {
        this.statusTab = tab.id ?? tab;
    }

    @action async refreshInvitations() {
        try {
            this.invitations = await this.network.loadInvitations();
        } catch (error) {
            this.notifications.serverError(error);
        }
    }

    @action async afterInvitationsSent() {
        await this.refreshInvitations();
        return this.hostRouter.refresh();
    }

    @action async resendInvitation(invitation) {
        try {
            await this.network.resendInvitation(invitation);
            this.notifications.success(this.intl.t('storefront.networks.invitations.resent', { email: invitation.email }));
            await this.refreshInvitations();
        } catch (error) {
            this.notifications.serverError(error);
        }
    }

    @action revokeInvitation(invitation) {
        return this.modalsManager.confirm({
            title: this.intl.t('storefront.networks.invitations.revoke-title', { email: invitation.email }),
            body: this.intl.t('storefront.networks.invitations.revoke-body'),
            acceptButtonText: this.intl.t('storefront.networks.invitations.revoke'),
            acceptButtonScheme: 'danger',
            confirm: async (modal) => {
                modal.startLoading();

                try {
                    await this.network.revokeInvitation(invitation);
                    await this.refreshInvitations();
                    modal.done();
                } catch (error) {
                    modal.stopLoading();
                    this.notifications.serverError(error);
                }
            },
        });
    }

    /**
     * Assign one category to every selected store.
     */
    @action assignCategoryToSelected() {
        const stores = this.selectedStores;

        if (!stores.length) {
            return;
        }

        this.modalsManager.show('modals/add-store-to-category', {
            title: this.intl.t('storefront.networks.invitations.assign-category-count', { count: stores.length }),
            acceptButtonText: this.intl.t('storefront.networks.index.network.stores.assign-category'),
            acceptButtonIcon: 'check',
            network: this.network,
            store: stores[0],
            category: null,
            setCategory: (category) => this.modalsManager.setOption('category', category),
            confirm: async (modal) => {
                const category = modal.getOption('category');

                if (!category) {
                    return this.notifications.warning(this.intl.t('storefront.networks.invitations.pick-a-category'));
                }

                modal.startLoading();

                try {
                    for (const store of stores) {
                        await this.fetch.post(`networks/${this.network.id}/set-store-category`, { store: store.id, category: category.id }, { namespace: 'storefront/int/v1' });
                    }
                    await this.hostRouter.refresh();
                    modal.done();
                } catch (error) {
                    modal.stopLoading();
                    this.notifications.serverError(error);
                }
            },
        });
    }

    /**
     * Remove every selected store from the network.
     */
    @action removeSelected() {
        const stores = this.selectedStores;

        if (!stores.length) {
            return;
        }

        this.modalsManager.confirm({
            title: this.intl.t('storefront.networks.invitations.remove-count-title', { count: stores.length, networkName: this.network.name }),
            body: this.intl.t('storefront.networks.invitations.remove-body'),
            acceptButtonText: this.intl.t('storefront.networks.index.network.stores.remove-store-from-network'),
            acceptButtonScheme: 'danger',
            acceptButtonIcon: 'trash',
            confirm: async (modal) => {
                modal.startLoading();

                try {
                    await this.network.removeStores(stores);
                    await this.hostRouter.refresh();
                    modal.done();
                } catch (error) {
                    modal.stopLoading();
                    this.notifications.serverError(error);
                }
            },
        });
    }

    @action clearSelection() {
        this.selectedStores.forEach((row) => set(row, 'checked', false));
    }

    /**
     * The columns with what extensions registered under `storefront:network-store:table` merged in.
     *
     * @var {Array}
     */
    @cached get registeredColumns() {
        return this.mergeRegisteredColumns('network-store', this.columns);
    }

    /**
     * Toolbar buttons extensions registered under `storefront:network-store:table:actions`.
     *
     * @var {Array}
     */
    get registeredActionButtons() {
        return this.registeredTableActions('network-store');
    }

    get actionButtons() {
        return [
            ...(this.shell?.isCanvas
                ? [
                      {
                          id: 'view',
                          layoutSwitch: true,
                          selected: this.view,
                          icon: 'display',
                          helpText: this.intl.t('storefront.networks.index.network.stores.view'),
                          items: this.views.map((view) => ({ id: view.id, label: view.label, viewLabel: view.label, icon: view.icon, onClick: () => this.setView(view.id) })),
                      },
                  ]
                : []),
            {
                id: 'add-existing-store',
                icon: 'plus',
                text: this.intl.t('storefront.networks.invitations.add-existing-store'),
                permission: 'storefront update network',
                onClick: () => this.invite(this.network, 'own'),
            },
            {
                id: 'invite-stores',
                type: 'primary',
                icon: 'envelope-open-text',
                text: this.intl.t('storefront.networks.invitations.invite-stores'),
                permission: 'storefront update network',
                onClick: () => this.invite(this.network, 'email'),
            },
        ];
    }

    /** What the selection bar offers for the ticked stores. */
    get bulkActions() {
        return [
            {
                id: 'assign-category',
                label: this.intl.t('storefront.networks.index.network.stores.assign-category'),
                fn: this.assignCategoryToSelected,
                permission: 'storefront update network',
            },
            { id: 'approve', label: this.intl.t('storefront.networks.index.network.stores.approve-short'), fn: this.approveSelected, permission: 'storefront update network' },
            { id: 'suspend', label: this.intl.t('storefront.networks.index.network.stores.suspend-short'), fn: this.suspendSelected, permission: 'storefront update network' },
            {
                id: 'remove',
                label: this.intl.t('storefront.networks.index.network.stores.remove-short'),
                fn: this.removeSelected,
                class: 'text-red-500',
                permission: 'storefront update network',
            },
        ];
    }
}
