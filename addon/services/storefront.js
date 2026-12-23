import Service from '@ember/service';
import Evented from '@ember/object/evented';
import { inject as service } from '@ember/service';
import { get } from '@ember/object';
import { getOwner } from '@ember/application';
import { tracked } from '@glimmer/tracking';
import Point from '@fleetbase/fleetops-data/utils/geojson/point';

/**
 * Service to manage storefront operations.
 */

/** The New customer modal's fields; tracked so the inputs and the save check see each change. */
class CustomerDraft {
    @tracked name = '';
    @tracked email = '';
    @tracked phone = '';

    get payload() {
        return {
            name: this.name.trim(),
            email: this.email.trim() || null,
            phone: this.phone?.trim?.() || null,
        };
    }
}

export default class StorefrontService extends Service.extend(Evented) {
    @service store;
    @service intl;
    @service fetch;
    @service notifications;
    @service currentUser;
    @service modalsManager;
    @service storefrontFormSheet;
    @service abilities;
    @service socket;
    @tracked activeStoreId;
    @tracked activeNetworkId;
    @tracked pendingInvitations = [];
    /** The store's "needs attention" counts (orders to confirm, pickups ready, ...), shared by the dashboard strip and the sidebar badge. */
    @tracked attention = null;

    /** The latest attention load: `{ storeId, startedAt, promise }`. */
    attentionLoad = null;

    /**
     * Stores and networks created since the engine loaded its lists: the context switcher's
     * lists are loaded once, so it shows these until the next reload includes them.
     */
    @tracked createdStores = [];
    @tracked createdNetworks = [];

    /** Whether a page shows its records on the canvas backdrop map (the trucks' map view), so it claims no window. */
    @tracked showsBackdropMap = false;

    get hostRouter() {
        const owner = getOwner(this);

        return owner.hasRegistration('service:hostRouter') ? owner.lookup('service:hostRouter') : null;
    }

    /**
     * Gets the active store.
     * @returns {Object|null} The active store object.
     */
    get activeStore() {
        const activeStoreId = this.activeStoreId ?? this.currentUser.getOption('activeStorefront');

        return activeStoreId ? this.store.peekRecord('store', activeStoreId) : null;
    }

    /**
     * Gets the active network. A network is active only while the user is inside a
     * network page: the context is derived from the route, not persisted.
     * @returns {Object|null} The active network record.
     */
    get activeNetwork() {
        return this.activeNetworkId ? (this.store.peekRecord('network', this.activeNetworkId) ?? null) : null;
    }

    /**
     * Whether the console is scoped to a network instead of a store.
     * @returns {boolean}
     */
    get isNetworkContext() {
        return Boolean(this.activeNetwork);
    }

    /**
     * The active context type: a store or a network, never both at once.
     * @returns {'store'|'network'}
     */
    get activeContextType() {
        return this.isNetworkContext ? 'network' : 'store';
    }

    /**
     * The record the console is currently scoped to.
     * @returns {Object|null} the active network, otherwise the active store
     */
    get activeContext() {
        return this.activeNetwork ?? this.activeStore;
    }

    /**
     * Sets the active storefront.
     * @param {Object} store - The store to set as active.
     */
    setActiveStorefront(store) {
        this.currentUser.setOption('activeStorefront', store.id);
        this.activeStoreId = store.id;
        this.trigger('storefront.changed', store);
    }

    /**
     * Enters the network context for a network, or leaves it when given nothing.
     * @param {Object|null} network - The network to scope the console to.
     */
    setActiveNetwork(network = null) {
        const nextNetworkId = network?.id ?? null;

        if ((this.activeNetworkId ?? null) === nextNetworkId) {
            return;
        }

        this.activeNetworkId = nextNetworkId;
        this.trigger('storefront.context.changed', this.activeContextType, this.activeContext);
    }

    /**
     * Leaves the network context and returns to the active store.
     */
    clearActiveNetwork() {
        this.setActiveNetwork(null);
    }

    /**
     * Gets the active network or a specific property of it.
     * @param {string|null} property - The property to retrieve from the active network.
     * @returns {Object|null} The active network or its specific property.
     */
    getActiveNetwork(property = null) {
        if (this.activeNetwork) {
            if (typeof property === 'string') {
                return get(this.activeNetwork, property);
            }

            return this.activeNetwork;
        }

        return null;
    }

    /**
     * Gets the active store or a specific property of it.
     * @param {string|null} property - The property to retrieve from the active store.
     * @returns {Object|null} The active store or its specific property.
     */
    /**
     * Query scope for the active context: `{ network }` inside a network, `{ storefront }` for a store.
     * Every list and panel that can open in either context should take its scope from here.
     */
    /**
     * Whoever owns the records of the active context: the network, or else the store.
     * @param {String|null} property - a property to read off the owner, or nothing for the record
     */
    getContextOwner(property = null) {
        return this.isNetworkContext ? this.getActiveNetwork(property) : this.getActiveStore(property);
    }

    /** The morph type stored on owner-scoped records (promotions, campaigns, segments). */
    get contextOwnerType() {
        return this.isNetworkContext ? 'storefront:network' : 'storefront:store';
    }

    contextScope() {
        if (this.isNetworkContext) {
            return { network: this.getActiveNetwork('public_id') };
        }

        return { storefront: this.getActiveStore('public_id') };
    }

    getActiveStore(property = null) {
        if (this.activeStore) {
            if (typeof property === 'string') {
                return get(this.activeStore, property);
            }

            return this.activeStore;
        }

        return null;
    }

    /**
     * Finds the active store based on the current user's settings.
     * @returns {Object|null} The active store object or null if not found.
     */
    findActiveStore() {
        return this.activeStore;
    }

    /**
     * Synchronizes active storefront state after the store collection has loaded.
     * All tracked writes happen here instead of inside render-time getters.
     *
     * @param {Array|Object|null} stores loaded store collection
     * @returns {Object|null} the selected store
     */
    synchronizeActiveStore(stores = this.store.peekAll('store')) {
        const activeStoreId = this.activeStoreId ?? this.currentUser.getOption('activeStorefront');
        const activeStore = activeStoreId ? this.store.peekRecord('store', activeStoreId) : null;
        const firstStore = stores?.firstObject ?? Array.from(stores ?? [])[0] ?? null;
        const nextStore = activeStore ?? firstStore;
        const nextStoreId = nextStore?.id;

        this.currentUser.setOption('activeStorefront', nextStoreId);
        this.activeStoreId = nextStoreId;

        return nextStore;
    }

    /**
     * Loads the active store's attention counts from the analytics endpoint.
     *
     * The route loads them on entry (for the sidebar's Orders badge) and the dashboard's
     * attention strip loads them as it renders, moments later. With `maxAge` a caller takes
     * a load of the same store started that recently, in flight or settled, instead of
     * asking again; without it (an order event, a store switch) it always asks again.
     *
     * @param {Object} [options]
     * @param {Number} [options.maxAge=0] How old, in ms, a load of the same store may be.
     * @return {Promise<Object|null>}
     */
    loadAttention({ maxAge = 0 } = {}) {
        const storeId = this.activeStore?.public_id ?? this.activeStore?.id;

        if (!storeId) {
            this.attention = null;
            return Promise.resolve(null);
        }

        const last = this.attentionLoad;
        if (maxAge > 0 && last?.storeId === storeId && Date.now() - last.startedAt <= maxAge) {
            return last.promise;
        }

        const promise = (async () => {
            try {
                this.attention = await this.fetch.get('analytics/attention', { storefront: storeId }, { namespace: 'storefront/int/v1' });
            } catch {
                this.attention = null;
            }

            return this.attention;
        })();

        this.attentionLoad = { storeId, startedAt: Date.now(), promise };

        return promise;
    }

    /**
     * Alerts about an incoming order.
     * @param {string} orderId - The ID of the incoming order.
     * @param {Object} store - The store associated with the order.
     */
    async alertIncomingOrder(orderId, store) {
        const order = await this.store.queryRecord('order', {
            public_id: orderId,
            single: true,
            with: ['customer', 'payload', 'trackingNumber'],
        });

        this.playAlert();
        this.trigger('order.incoming', order, store);

        const alreadyAccepted = !['created', 'pending'].includes(order.status);

        this.modalsManager.show('modals/incoming-order', {
            title: this.intl.t('storefront.service.storefront.new-incoming-order'),
            acceptButtonText: alreadyAccepted ? this.intl.t('common.ok') : this.intl.t('storefront.service.storefront.accept-order'),
            acceptButtonScheme: alreadyAccepted ? 'primary' : 'success',
            acceptButtonIcon: 'check',
            acceptButtonIconPrefix: 'fas',
            hideDeclineButton: alreadyAccepted,
            declineButtonText: this.intl.t('storefront.service.storefront.decline-order'),
            declineButtonScheme: 'danger',
            closeButton: false,
            backdropClose: false,
            modalClass: 'scrollable-height-dialog storefront-incoming-order-modal',
            order,
            store,
            confirm: async (modal) => {
                modal.startLoading();

                if (alreadyAccepted) return modal.done();

                try {
                    await this.fetch.post('orders/accept', { order: order.id }, { namespace: 'storefront/int/v1' });
                    this.trigger('order.accepted', order);
                    modal.done();
                } catch (error) {
                    modal.stopLoading();
                    this.notifications.serverError(error);
                }
            },
        });
    }

    /**
     * Listens for incoming orders and handles them.
     */
    async listenForIncomingOrders() {
        const store = this.findActiveStore();

        if (!store) {
            return;
        }

        // create socketcluster client
        const socket = this.socket.instance();

        // listen on company channel
        const channel = socket.subscribe(`storefront.${store.public_id}`);

        // listen to channel for events
        await channel.listener('subscribe').once();

        // get incoming data and console out
        for await (let broadcast of channel) {
            if (broadcast.event === 'order.created') {
                console.log('[new order]', broadcast);
                this.trigger('order.broadcasted', broadcast);
                this.alertIncomingOrder(broadcast.data.id, store);
            }
        }

        // disconnect when transitioning
        this.hostRouter?.on('routeWillChange', channel.close);
    }

    /**
     * Creates the first store with given options.
     * @param {Object} [options={}] - Options for creating the first store.
     */
    createFirstStore(options = {}) {
        const store = this.store.createRecord('store');
        const currency = this.currentUser.getWhoisProperty('currency.code');

        if (currency) {
            store.setProperties({ currency });
        }

        this.modalsManager.show('modals/create-first-store', {
            title: this.intl.t('storefront.service.storefront.create-first-storefront'),
            acceptButtonIcon: 'check',
            acceptButtonIconPrefix: 'fas',
            acceptButtonDisabled: this.abilities.cannot('storefront create store'),
            closeButton: false,
            backdropClose: false,
            keyboard: true,
            hideDeclineButton: false,
            declineButtonDisabled: false,
            declineButtonIcon: 'times',
            declineButtonIconPrefix: 'fas',
            store,
            confirm: async (modal) => {
                modal.startLoading();

                try {
                    await store.save();
                    this.notifications.success(this.intl.t('storefront.service.storefront.storefront-has-been-create-success'));
                    this.createdStores = [...this.createdStores, store];
                    this.setActiveStorefront(store);
                    modal.done();
                    // The engine loaded with no store: reload it so the page, the order alerts and the counts are the new store's.
                    this.hostRouter?.refresh();
                } catch (error) {
                    modal.stopLoading();
                    this.notifications.serverError(error);
                }
            },
            decline: () => {
                this.hostRouter?.transitionTo('console');
            },
            ...options,
        });
    }

    /**
     * Creates a new storefront with given options.
     * @param {Object} [options={}] - Options for creating the new storefront.
     */
    createNewStorefront(options = {}) {
        const store = this.store.createRecord('store');
        const currency = this.currentUser.getWhoisProperty('currency.code');

        if (currency) {
            store.setProperties({ currency });
        }

        this.storefrontFormSheet.show('modals/create-store', {
            title: this.intl.t('storefront.service.storefront.create-new-storefront'),
            acceptButtonIcon: 'check',
            acceptButtonIconPrefix: 'fas',
            declineButtonIcon: 'times',
            declineButtonIconPrefix: 'fas',
            store,
            // A cancelled create left its new store in the store.
            onDecline: () => {
                if (store.isNew) {
                    store.rollbackAttributes();
                }
            },
            confirm: async (modal) => {
                modal.startLoading();

                try {
                    await store.save();
                    this.notifications.success(this.intl.t('storefront.service.storefront.storefront-create-success'));
                    this.createdStores = [...this.createdStores, store];
                    this.setActiveStorefront(store);
                    if (typeof options?.onSuccess === 'function') {
                        options.onSuccess(store);
                    }
                    modal.done();
                } catch (error) {
                    modal.stopLoading();
                    this.notifications.serverError(error);
                }
            },
            ...options,
        });
    }

    /**
     * Open network invitations addressed to the active store, for the dashboard banner and the switcher badge.
     */
    async loadPendingInvitations() {
        const storeId = this.getActiveStore('public_id');

        if (!storeId) {
            this.pendingInvitations = [];
            return [];
        }

        try {
            const invitations = await this.fetch.get('networks/invitations/pending', { storefront: storeId }, { namespace: 'storefront/int/v1' });
            this.pendingInvitations = Array.isArray(invitations) ? invitations : [];
        } catch {
            this.pendingInvitations = [];
        }

        return this.pendingInvitations;
    }

    /**
     * Creates a new network with given options.
     * @param {Object} [options={}] - Options for creating the network; `onSuccess(network)` runs after it saves.
     */
    createNewNetwork(options = {}) {
        const network = this.store.createRecord('network');
        const currency = this.currentUser.getWhoisProperty('currency.code');

        if (currency) {
            network.setProperties({ currency });
        }

        this.storefrontFormSheet.show('modals/create-network', {
            title: this.intl.t('storefront.networks.index.create-new-network'),
            acceptButtonIcon: 'check',
            acceptButtonIconPrefix: 'fas',
            declineButtonIcon: 'times',
            declineButtonIconPrefix: 'fas',
            network,
            confirm: async (modal) => {
                modal.startLoading();

                try {
                    await network.save();
                    this.notifications.success(this.intl.t('storefront.networks.index.success-message'));
                    this.createdNetworks = [...this.createdNetworks, network];
                    if (typeof options?.onSuccess === 'function') {
                        options.onSuccess(network);
                    }
                    modal.done();
                } catch (error) {
                    modal.stopLoading();
                    this.notifications.serverError(error);
                }
            },
            decline: (modal) => {
                network.destroyRecord();
                modal.done();
            },
            ...options,
        });
    }

    /**
     * Plays an alert sound.
     */
    playAlert() {
        // eslint-disable-next-line no-undef
        const alert = new Audio('/sounds/storefront_order_alert.mp3');

        try {
            alert.play();
        } catch (error) {
            // do nothing with error
        }
    }

    /**
     * Opens the New customer modal and saves through Storefront's own customers endpoint
     * (Fleet-Ops has no customer create route). The saved customer is handed to `onSaved`.
     *
     * @param {Object} [options]
     * @param {Function} [options.onSaved] called with the new customer record
     */
    createCustomer({ onSaved } = {}) {
        const draft = new CustomerDraft();

        this.storefrontFormSheet.show('modals/new-customer', {
            title: this.intl.t('storefront.customers.create.title'),
            acceptButtonText: this.intl.t('storefront.customers.create.save'),
            acceptButtonIcon: 'check',
            keepOpen: true,
            draft,
            confirm: async (modal) => {
                if (!draft.name.trim()) {
                    this.notifications.warning(this.intl.t('storefront.customers.panel.name-required'));
                    return;
                }

                modal.startLoading();

                try {
                    const response = await this.fetch.post('customers', { customer: draft.payload }, { namespace: 'storefront/int/v1' });
                    const customer = this.store.push(this.store.normalize('customer', response.customer));

                    this.notifications.success(this.intl.t('storefront.customers.create.saved', { name: customer.name }));
                    modal.done();
                    onSaved?.(customer);
                } catch (error) {
                    modal.stopLoading();
                    this.notifications.serverError(error);
                }
            },
        });
    }

    /**
     * Opens the address form for a customer and saves the address as a Fleet-Ops place they own,
     * so it is one of their saved places from then on. `onSaved` receives the new place.
     */
    addCustomerAddress(customer, { onSaved } = {}) {
        if (!customer?.id) {
            return;
        }

        const place = this.store.createRecord('place', {});
        const discard = () => {
            if (place.isNew && !place.isDestroyed) {
                place.unloadRecord();
            }
        };

        this.storefrontFormSheet.show('modals/store-location-form', {
            title: this.intl.t('storefront.customers.addresses.new-title', { name: customer.name }),
            acceptButtonText: this.intl.t('storefront.customers.addresses.save'),
            acceptButtonIcon: 'check',
            keepOpen: true,
            place,
            autocomplete: (selected = {}) => {
                const name = place.name;
                place.setProperties({ ...selected, name: name || selected.name });

                const coordinatesInput = this.storefrontFormSheet.getOption('coordinatesInputComponent');
                const coordinates = selected.location?.coordinates;
                if (coordinatesInput && Array.isArray(coordinates)) {
                    const [longitude, latitude] = coordinates;
                    coordinatesInput.updateCoordinates(latitude, longitude);
                }
            },
            setCoordinatesInput: (coordinatesInput) => {
                this.storefrontFormSheet.setOption('coordinatesInputComponent', coordinatesInput);
            },
            updatePlaceCoordinates: ({ latitude, longitude }) => {
                place.setProperties({ location: new Point(longitude, latitude) });
            },
            decline: (modal) => {
                discard();
                modal.done();
            },
            confirm: async (modal) => {
                if (!String(place.street1 ?? '').trim()) {
                    this.notifications.warning(this.intl.t('storefront.customers.addresses.street-required'));
                    return;
                }

                modal.startLoading();

                try {
                    const attributes = place.serialize();
                    const response = await this.fetch.post('places', {
                        place: { ...attributes, owner_uuid: customer.id, owner_type: 'fleet-ops:contact' },
                    });
                    const saved = this.store.push(this.store.normalize('place', response?.place ?? response));

                    discard();
                    customer.places?.pushObject?.(saved);
                    this.notifications.success(this.intl.t('storefront.customers.addresses.saved', { name: customer.name }));
                    await onSaved?.(saved);
                    modal.done();
                } catch (error) {
                    modal.stopLoading();
                    this.notifications.serverError(error);
                }
            },
        });
    }

    /**
     * Issue a store or network a new storefront key after confirming that apps using the
     * old key stop working at once. The new key is pushed into the record without making
     * it dirty, so every place that shows the key updates and no save is pending.
     */
    rotateKey(record) {
        const type = record?.constructor?.modelName;

        if (!record?.id || !['store', 'network'].includes(type)) {
            return;
        }

        this.modalsManager.confirm({
            title: this.intl.t('storefront.settings.rotate-key.title', { type }),
            body: this.intl.t('storefront.settings.rotate-key.body', { type, name: record.name }),
            acceptButtonText: this.intl.t('storefront.settings.rotate-key.confirm'),
            acceptButtonType: 'danger',
            acceptButtonIcon: 'rotate',
            confirm: async (modal) => {
                modal.startLoading();

                try {
                    const { key } = await this.fetch.post(`${type}s/${record.id}/rotate-key`, {}, { namespace: 'storefront/int/v1' });

                    this.store.push({ data: { id: record.id, type, attributes: { key } } });
                    this.notifications.success(this.intl.t('storefront.settings.rotate-key.done', { type }));
                    modal.done();
                } catch (error) {
                    modal.stopLoading();
                    this.notifications.serverError(error);
                }
            },
        });
    }
}
