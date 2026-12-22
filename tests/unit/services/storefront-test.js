import { module, test } from 'qunit';
import { setupTest } from 'dummy/tests/helpers';

class CurrentUserStub {
    static create(props = {}) {
        return Object.assign(new this(), props);
    }

    options = {};

    getOption(key) {
        return this.options[key];
    }

    setOption(key, value) {
        this.options[key] = value;
    }

    getWhoisProperty() {
        return undefined;
    }
}

/** Records the modals shown, so a test can confirm one. */
class ModalsManagerStub {
    static create(props = {}) {
        return Object.assign(new this(), props);
    }

    shown = [];

    show(name, options) {
        this.shown.push({ name, options });
    }

    async confirm(index = 0) {
        await this.shown[index].options.confirm({ startLoading() {}, stopLoading() {}, done() {} });
    }
}

class NotificationsStub {
    static create(props = {}) {
        return Object.assign(new this(), props);
    }

    success() {}
    serverError() {}
}

class IntlStub {
    static create(props = {}) {
        return Object.assign(new this(), props);
    }

    t(key) {
        return key;
    }
}

class AbilitiesStub {
    static create(props = {}) {
        return Object.assign(new this(), props);
    }

    cannot() {
        return false;
    }
}

class HostRouterStub {
    static create(props = {}) {
        return Object.assign(new this(), props);
    }

    refreshCount = 0;

    refresh() {
        this.refreshCount++;
        return Promise.resolve();
    }
}

class StoreStub {
    static create(props = {}) {
        return Object.assign(new this(), props);
    }

    stores = [
        { id: 'store_uuid', name: 'Fleetbase Market' },
        { id: 'next_store_uuid', name: 'Next Store' },
    ];

    peekAll(modelName) {
        if (modelName === 'store') {
            return {
                firstObject: this.stores[0],
            };
        }

        return {
            firstObject: undefined,
        };
    }

    networks = [{ id: 'network_uuid', name: 'Downtown Market', public_id: 'network_123' }];

    /** A new record that gets its id when saved. */
    createRecord(modelName) {
        return {
            modelName,
            id: null,
            setProperties(properties) {
                Object.assign(this, properties);
            },
            async save() {
                this.id = `new_${modelName}_uuid`;
            },
        };
    }

    peekRecord(modelName, id) {
        if (modelName === 'store') {
            return this.stores.find((store) => store.id === id);
        }

        if (modelName === 'network') {
            return this.networks.find((network) => network.id === id);
        }
    }
}

module('Unit | Service | storefront', function (hooks) {
    setupTest(hooks);

    hooks.beforeEach(function () {
        this.owner.register('service:current-user', CurrentUserStub);
        this.owner.register('service:store', StoreStub);
    });

    test('it exists', function (assert) {
        let service = this.owner.lookup('service:storefront');
        assert.ok(service);
    });

    test('it tracks active store changes reactively', function (assert) {
        const service = this.owner.lookup('service:storefront');
        const currentUser = this.owner.lookup('service:current-user');

        service.setActiveStorefront({ id: 'next_store_uuid', name: 'Next Store' });

        assert.strictEqual(currentUser.getOption('activeStorefront'), 'next_store_uuid', 'persists the active store id');
        assert.strictEqual(service.activeStoreId, 'next_store_uuid', 'tracks the active store id');
        assert.strictEqual(service.activeStore.name, 'Next Store', 'resolves active store from the tracked id');
    });

    test('active store lookup is read-only until stores are synchronized', function (assert) {
        const service = this.owner.lookup('service:storefront');
        const currentUser = this.owner.lookup('service:current-user');

        assert.strictEqual(service.activeStore, null, 'does not select a store while a getter is being consumed');
        assert.strictEqual(service.findActiveStore(), null, 'legacy lookup remains read-only');
        assert.strictEqual(currentUser.getOption('activeStorefront'), undefined, 'does not persist from a getter');
        assert.strictEqual(service.activeStoreId, undefined, 'does not mutate tracked state from a getter');
    });

    test('it synchronizes tracked active store id from the first available store', function (assert) {
        const service = this.owner.lookup('service:storefront');
        const currentUser = this.owner.lookup('service:current-user');
        const activeStore = service.synchronizeActiveStore();

        assert.strictEqual(activeStore.id, 'store_uuid', 'falls back to the first store');
        assert.strictEqual(currentUser.getOption('activeStorefront'), 'store_uuid', 'persists the fallback store id');
        assert.strictEqual(service.activeStoreId, 'store_uuid', 'tracks the fallback store id');
    });

    test('it replaces stale selections and clears state when no stores exist', function (assert) {
        const service = this.owner.lookup('service:storefront');
        const currentUser = this.owner.lookup('service:current-user');
        const store = this.owner.lookup('service:store');

        currentUser.setOption('activeStorefront', 'missing_store_uuid');
        assert.strictEqual(service.synchronizeActiveStore().id, 'store_uuid', 'replaces a stale selection with the first loaded store');

        store.stores = [];
        assert.strictEqual(service.synchronizeActiveStore([]), null, 'supports a new user with no storefront');
        assert.strictEqual(currentUser.getOption('activeStorefront'), undefined, 'clears the stale persisted selection');
        assert.strictEqual(service.activeStoreId, undefined, 'clears tracked selection outside render');
        assert.strictEqual(service.activeStore, null, 'empty state remains safe to consume from widgets');
    });

    test('it is in the store context until a network is entered', function (assert) {
        const service = this.owner.lookup('service:storefront');
        service.synchronizeActiveStore();

        assert.strictEqual(service.activeNetwork, null, 'no network is active by default');
        assert.false(service.isNetworkContext, 'defaults to the store context');
        assert.strictEqual(service.activeContextType, 'store');
        assert.strictEqual(service.activeContext.id, 'store_uuid', 'the active context is the active store');
        assert.strictEqual(service.getActiveNetwork('name'), null, 'network lookups are empty outside a network');
    });

    test('entering a network scopes the console to it without touching the active store', function (assert) {
        const service = this.owner.lookup('service:storefront');
        const currentUser = this.owner.lookup('service:current-user');
        const events = [];
        service.synchronizeActiveStore();
        service.on('storefront.context.changed', (type, context) => events.push([type, context?.id]));

        service.setActiveNetwork({ id: 'network_uuid' });

        assert.true(service.isNetworkContext, 'the network context is active');
        assert.strictEqual(service.activeContextType, 'network');
        assert.strictEqual(service.activeNetwork.name, 'Downtown Market', 'resolves the network from the store');
        assert.strictEqual(service.activeContext.id, 'network_uuid', 'the active context is the network');
        assert.strictEqual(service.getActiveNetwork('public_id'), 'network_123', 'reads properties of the active network');
        assert.strictEqual(service.activeStore.id, 'store_uuid', 'the active store is kept for when the user leaves the network');
        assert.strictEqual(currentUser.getOption('activeStorefront'), 'store_uuid', 'the network context is not persisted as the storefront');

        service.setActiveNetwork({ id: 'network_uuid' });
        assert.deepEqual(events, [['network', 'network_uuid']], 'setting the same network again does not re-announce the context');

        service.clearActiveNetwork();
        assert.false(service.isNetworkContext, 'leaving the network returns to the store context');
        assert.deepEqual(events, [
            ['network', 'network_uuid'],
            ['store', 'store_uuid'],
        ]);
    });

    test('a network that is not loaded leaves the console in the store context', function (assert) {
        const service = this.owner.lookup('service:storefront');
        service.setActiveNetwork({ id: 'missing_network_uuid' });

        assert.strictEqual(service.activeNetwork, null, 'an unknown network does not resolve');
        assert.false(service.isNetworkContext, 'the store context stays in charge');
    });

    test('a store or network created from its modal is remembered for the lists loaded before it', async function (assert) {
        this.owner.register('service:modals-manager', ModalsManagerStub);
        this.owner.register('service:notifications', NotificationsStub);
        this.owner.register('service:intl', IntlStub);
        this.owner.register('service:abilities', AbilitiesStub);
        const service = this.owner.lookup('service:storefront');
        const modalsManager = this.owner.lookup('service:modals-manager');
        const created = [];

        service.createNewStorefront({ onSuccess: (store) => created.push(store) });
        await modalsManager.confirm(0);
        service.createNewNetwork({ onSuccess: (network) => created.push(network) });
        await modalsManager.confirm(1);

        assert.deepEqual(
            service.createdStores.map((store) => store.id),
            ['new_store_uuid'],
            'the saved store is remembered'
        );
        assert.deepEqual(
            service.createdNetworks.map((network) => network.id),
            ['new_network_uuid'],
            'the saved network is remembered'
        );
        assert.strictEqual(service.activeStoreId, 'new_store_uuid', 'the new store becomes active');
        assert.deepEqual(
            created.map((record) => record.id),
            ['new_store_uuid', 'new_network_uuid'],
            'callers still hear about each record'
        );
    });

    test('the first store is remembered and the engine reloads for it', async function (assert) {
        this.owner.register('service:modals-manager', ModalsManagerStub);
        this.owner.register('service:notifications', NotificationsStub);
        this.owner.register('service:intl', IntlStub);
        this.owner.register('service:abilities', AbilitiesStub);
        this.owner.register('service:hostRouter', HostRouterStub);
        const service = this.owner.lookup('service:storefront');
        const modalsManager = this.owner.lookup('service:modals-manager');
        const hostRouter = this.owner.lookup('service:hostRouter');

        service.createFirstStore();
        await modalsManager.confirm(0);

        assert.deepEqual(
            service.createdStores.map((store) => store.id),
            ['new_store_uuid']
        );
        assert.strictEqual(service.activeStoreId, 'new_store_uuid');
        assert.strictEqual(hostRouter.refreshCount, 1, 'the engine loaded with no store reloads for the new one');
    });

    module('loadAttention', function (hooks) {
        hooks.beforeEach(function () {
            const calls = (this.calls = []);
            this.owner.register(
                'service:fetch',
                class {
                    static create(props = {}) {
                        return Object.assign(new this(), props);
                    }

                    async get(path, query) {
                        calls.push(query.storefront);
                        return { orders_to_confirm: calls.length };
                    }
                }
            );
            this.service = this.owner.lookup('service:storefront');
            this.service.setActiveStorefront({ id: 'store_uuid' });
        });

        test('a load with maxAge takes a recent load of the same store', async function (assert) {
            const first = this.service.loadAttention();
            const second = this.service.loadAttention({ maxAge: 10000 });

            assert.strictEqual(second, first);
            assert.deepEqual(await second, { orders_to_confirm: 1 });
            assert.deepEqual(this.calls, ['store_uuid']);
        });

        test('a load without maxAge always asks again', async function (assert) {
            await this.service.loadAttention();
            await this.service.loadAttention();

            assert.deepEqual(this.calls, ['store_uuid', 'store_uuid']);
            assert.deepEqual(this.service.attention, { orders_to_confirm: 2 });
        });

        test('a load of another store, or an old load, is not reused', async function (assert) {
            await this.service.loadAttention();
            this.service.attentionLoad.startedAt -= 20000;
            await this.service.loadAttention({ maxAge: 10000 });

            this.service.setActiveStorefront({ id: 'next_store_uuid' });
            await this.service.loadAttention({ maxAge: 10000 });

            assert.deepEqual(this.calls, ['store_uuid', 'store_uuid', 'next_store_uuid']);
        });

        test('no active store answers null without a request', async function (assert) {
            this.owner.lookup('service:current-user').setOption('activeStorefront', null);
            this.service.activeStoreId = null;

            assert.strictEqual(await this.service.loadAttention({ maxAge: 10000 }), null);
            assert.strictEqual(this.service.attention, null);
            assert.deepEqual(this.calls, []);
        });
    });
});
