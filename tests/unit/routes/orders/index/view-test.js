import { module, test } from 'qunit';
import { setupTest } from 'dummy/tests/helpers';
import Service from '@ember/service';

module('Unit | Route | orders/index/view', function (hooks) {
    setupTest(hooks);

    test('it exists', function (assert) {
        let route = this.owner.lookup('route:orders/index/view');
        assert.ok(route);
    });

    test('it loads order details from the Storefront internal namespace', async function (assert) {
        assert.expect(8);

        class FetchStub extends Service {
            get(path, params, options) {
                assert.strictEqual(path, 'orders/order_test');
                assert.strictEqual(params.storefront, 'store_test', 'scoped to the active store');
                assert.ok(Array.isArray(params.with) && params.with.includes('payload'), 'eager-loads the payload');
                assert.strictEqual(options.namespace, 'storefront/int/v1');
                assert.true(options.normalizeToEmberData);
                assert.strictEqual(options.normalizeModelType, 'order');

                return Promise.resolve({ id: 'order_test' });
            }
        }

        class StorefrontStub extends Service {
            contextScope() {
                return this.isNetworkContext ? { network: this.activeNetwork?.public_id } : { storefront: this.activeStore?.public_id };
            }

            getActiveStore(key) {
                assert.strictEqual(key, 'public_id');
                return 'store_test';
            }
        }

        this.owner.register('service:fetch', FetchStub);
        this.owner.register('service:storefront', StorefrontStub);

        const route = this.owner.lookup('route:orders/index/view');
        const order = await route.model({ public_id: 'order_test' });

        assert.deepEqual(order, { id: 'order_test' });
    });

    test('its crumb, and so its tab, is named by the tracking number', function (assert) {
        const crumbs = [
            { label: 'Storefront', route: 'console.storefront' },
            { label: 'Orders', route: 'console.storefront.orders' },
            { label: 'View', route: 'console.storefront.orders.index.view', models: ['order_1'] },
        ];
        this.owner.register(
            'service:context-bar',
            class extends Service {
                defaultCrumbs = crumbs;
                setCrumbs(set) {
                    this.set = set;
                }
            }
        );
        const contextBar = this.owner.lookup('service:context-bar');
        const route = this.owner.lookup('route:orders/index/view');

        route.nameOrderCrumb({ public_id: 'order_1', tracking: 'TRU6068151382US' });
        assert.deepEqual(contextBar.set, [
            crumbs[0],
            crumbs[1],
            { label: 'TRU6068151382US', tabTitle: 'TRU6068151382US', route: 'console.storefront.orders.index.view', models: ['order_1'] },
        ]);

        route.nameOrderCrumb({ public_id: 'order_1' });
        assert.strictEqual(contextBar.set[2].label, 'order_1', 'its id when it has no tracking number');

        contextBar.set = null;
        contextBar.defaultCrumbs = crumbs.slice(0, 2);
        route.nameOrderCrumb({ public_id: 'order_1' });
        assert.strictEqual(contextBar.set, null, 'nothing once the order is closed');
    });
});
