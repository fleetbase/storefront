import { module, test } from 'qunit';
import { registerStorefrontInPallet, registerWidgets } from '@fleetbase/storefront-engine/extension';

module('Unit | Extension', function () {
    test('registers storefront dashboard widgets', function (assert) {
        const dashboards = [];
        const widgetRegistrations = [];
        const widgetService = {
            registerDashboard(id) {
                dashboards.push(id);
            },
            registerWidgets(id, widgets) {
                widgetRegistrations.push({ id, widgets });
            },
        };

        registerWidgets(widgetService);

        const storefrontRegistration = widgetRegistrations.find((registration) => registration.id === 'storefront');
        const dashboardRegistration = widgetRegistrations.find((registration) => registration.id === 'dashboard');

        assert.deepEqual(dashboards, ['storefront']);
        assert.deepEqual(
            storefrontRegistration.widgets.map((widget) => widget.id),
            [
                'storefront-attention-strip-widget',
                'storefront-kpi-revenue-widget',
                'storefront-kpi-orders-widget',
                'storefront-kpi-aov-widget',
                'storefront-kpi-active-orders-widget',
                'storefront-kpi-completed-orders-widget',
                'storefront-kpi-customers-widget',
                'storefront-kpi-cart-conversion-widget',
                'storefront-kpi-cancellation-rate-widget',
                'storefront-revenue-trend-widget',
                'storefront-top-products-widget',
                'storefront-orders-widget',
                'storefront-customer-insights-widget',
                'storefront-orders-by-status-widget',
                'storefront-metrics-widget',
                'storefront-customers-widget',
            ]
        );
        assert.deepEqual(
            storefrontRegistration.widgets.filter((widget) => widget.options?.default || widget._options?.default).map((widget) => widget.id),
            [
                'storefront-attention-strip-widget',
                'storefront-kpi-revenue-widget',
                'storefront-kpi-orders-widget',
                'storefront-kpi-aov-widget',
                'storefront-kpi-cart-conversion-widget',
                'storefront-revenue-trend-widget',
                'storefront-top-products-widget',
                'storefront-orders-widget',
                'storefront-customer-insights-widget',
                'storefront-orders-by-status-widget',
                'storefront-customers-widget',
            ]
        );
        assert.deepEqual(storefrontRegistration.widgets.find((widget) => widget.id === 'storefront-revenue-trend-widget').grid_options, { w: 6, h: 10, minW: 5, minH: 9 });
        assert.deepEqual(storefrontRegistration.widgets.find((widget) => widget.id === 'storefront-orders-by-status-widget').grid_options, { w: 6, h: 9, minW: 5, minH: 8 });
        assert.deepEqual(storefrontRegistration.widgets.find((widget) => widget.id === 'storefront-top-products-widget').grid_options, { w: 6, h: 10, minW: 5, minH: 9 });
        assert.deepEqual(storefrontRegistration.widgets.find((widget) => widget.id === 'storefront-customer-insights-widget').grid_options, { w: 6, h: 9, minW: 5, minH: 8 });
        assert.deepEqual(
            dashboardRegistration.widgets.map((widget) => widget.id),
            ['storefront-key-metrics-widget']
        );
    });

    test('registerStorefrontInPallet adds the tab, the list entries and the category field to Pallet', function (assert) {
        const tabs = [];
        const added = {};
        registerStorefrontInPallet({ registerMenuItem: (registry, item) => tabs.push([registry, item.slug]) }, { register: (registry, list, key, value) => (added[registry] = value) });
        const t = (key) => key;
        const { 'pallet:product': product, 'pallet:category': category } = added;
        const linked = { storefront_product_uuid: 'a' };

        assert.deepEqual(tabs, [
            ['pallet:component:product:details', 'storefront'],
            ['engine:pallet', 'storefront-sync'],
        ]);
        assert.deepEqual([product.badges(linked, t)[0].tone, product.badges({}, t)[0].tone], ['pk-sky', 'pk-neu']);
        assert.deepEqual(product.views({ groups: { 'storefront-unlinked': 4 } }, t)[0].count, 4);
        assert.deepEqual([product.facts(linked, t, 'archive').length, product.facts(linked, t, 'elsewhere').length], [1, 0]);
        assert.strictEqual(product.columns(t)[0].cell({}).muted, true);

        const opened = [];
        const doc = { intl: { t }, goTab: (tab) => opened.push(tab), flow: { sheet: (component, args) => opened.push([component.path, args.products]) } };
        product.menu(linked, t, doc)[0].run();
        product.menu({}, t, doc)[0].run();
        assert.deepEqual(opened, ['storefront', ['product/pallet-link', [{}]]]);
        const order = added['pallet:sales-order'];
        const sold = { ext: { storefront: { id: 'order_1', store: 'Market', order: { id: 'order_1' }, payment: { state: 'to_collect' } } } };
        assert.deepEqual([order.badges({}, t), order.facts({}, t), order.menu({}, t, doc)], [[], [], []], 'an order of nobody’s store shows nothing');
        assert.deepEqual([order.badges(sold, t)[0].tone, order.facts(sold, t).length, order.columns(t)[0].cell(sold).text], ['pk-warn', 1, 'order_1']);
        assert.deepEqual([category.facts({}, t).length, category.facts({ storefront_category_uuid: 'b' }, t).length], [0, 1]);
    });
});
