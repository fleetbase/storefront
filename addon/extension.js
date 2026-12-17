import { Widget, ExtensionComponent, MenuItem } from '@fleetbase/ember-core/contracts';

/** Name of the backdrop the trucks pages show their map on. */
export const STOREFRONT_TRUCKS_BACKDROP = 'storefront:trucks-map';

/** The trucks pages (the store's and a network's) and a network's stores page, whose map views draw on the backdrop. */
export const STOREFRONT_TRUCKS_BACKDROP_ROUTES = ['console.storefront.food-trucks', 'console.storefront.networks.index.network.trucks', 'console.storefront.networks.index.network.stores'];

function createStorefrontKeyMetricsWidget() {
    return new Widget({
        id: 'storefront-key-metrics-widget',
        name: 'Storefront Metrics (Legacy)',
        description: 'Legacy grouped Storefront metrics.',
        icon: 'store',
        component: new ExtensionComponent('@fleetbase/storefront-engine', 'widget/storefront-key-metrics'),
        grid_options: { w: 12, h: 7, minW: 8, minH: 7 },
        options: { title: 'Storefront Metrics' },
        category: 'Legacy',
        default: false,
    });
}

export function registerWidgets(widgetService) {
    widgetService.registerDashboard('storefront');

    widgetService.registerWidgets('storefront', [
        new Widget({
            id: 'storefront-attention-strip-widget',
            name: 'Needs attention',
            description: 'What the store acts on today: orders to confirm, pickups, stock, trucks, invitations.',
            icon: 'bell',
            component: new ExtensionComponent('@fleetbase/storefront-engine', 'widget/attention-strip'),
            grid_options: { w: 12, h: 4, minW: 6, minH: 4 },
            options: { wrapperClass: 'bordered-classic' },
            category: 'Operations',
            default: true,
        }),
        new Widget({
            id: 'storefront-kpi-revenue-widget',
            name: 'Revenue',
            description: 'Storefront revenue for the current period with trend.',
            icon: 'sack-dollar',
            component: new ExtensionComponent('@fleetbase/storefront-engine', 'widget/kpi-revenue'),
            grid_options: { w: 3, h: 4, minW: 3, minH: 4 },
            category: 'KPI Tiles',
            default: true,
        }),
        new Widget({
            id: 'storefront-kpi-orders-widget',
            name: 'Orders',
            description: 'Order volume for the current period with trend.',
            icon: 'bag-shopping',
            component: new ExtensionComponent('@fleetbase/storefront-engine', 'widget/kpi-orders'),
            grid_options: { w: 3, h: 4, minW: 3, minH: 4 },
            category: 'KPI Tiles',
            default: true,
        }),
        new Widget({
            id: 'storefront-kpi-aov-widget',
            name: 'Average Order Value',
            description: 'Average order value for non-canceled Storefront orders.',
            icon: 'receipt',
            component: new ExtensionComponent('@fleetbase/storefront-engine', 'widget/kpi-aov'),
            grid_options: { w: 3, h: 4, minW: 3, minH: 4 },
            category: 'KPI Tiles',
            default: true,
        }),
        new Widget({
            id: 'storefront-kpi-active-orders-widget',
            name: 'Active Orders',
            description: 'Orders currently moving through fulfillment.',
            icon: 'bolt',
            component: new ExtensionComponent('@fleetbase/storefront-engine', 'widget/kpi-active-orders'),
            grid_options: { w: 3, h: 4, minW: 3, minH: 4 },
            category: 'KPI Tiles',
            default: false,
        }),
        new Widget({
            id: 'storefront-kpi-completed-orders-widget',
            name: 'Completed Orders',
            description: 'Completed orders for the current period.',
            icon: 'circle-check',
            component: new ExtensionComponent('@fleetbase/storefront-engine', 'widget/kpi-completed-orders'),
            grid_options: { w: 3, h: 4, minW: 3, minH: 4 },
            category: 'KPI Tiles',
            default: false,
        }),
        new Widget({
            id: 'storefront-kpi-customers-widget',
            name: 'Customers',
            description: 'Unique customers ordering during the current period.',
            icon: 'users',
            component: new ExtensionComponent('@fleetbase/storefront-engine', 'widget/kpi-customers'),
            grid_options: { w: 3, h: 4, minW: 3, minH: 4 },
            category: 'KPI Tiles',
            default: false,
        }),
        new Widget({
            id: 'storefront-kpi-cart-conversion-widget',
            name: 'Cart Conversion',
            description: 'Orders as a percentage of carts created in the current period.',
            icon: 'cart-shopping',
            component: new ExtensionComponent('@fleetbase/storefront-engine', 'widget/kpi-cart-conversion'),
            grid_options: { w: 3, h: 4, minW: 3, minH: 4 },
            category: 'KPI Tiles',
            default: true,
        }),
        new Widget({
            id: 'storefront-kpi-cancellation-rate-widget',
            name: 'Cancellation Rate',
            description: 'Canceled orders as a percentage of current period order volume.',
            icon: 'ban',
            component: new ExtensionComponent('@fleetbase/storefront-engine', 'widget/kpi-cancellation-rate'),
            grid_options: { w: 3, h: 4, minW: 3, minH: 4 },
            category: 'KPI Tiles',
            default: false,
        }),
        new Widget({
            id: 'storefront-revenue-trend-widget',
            name: 'Revenue Trend',
            description: 'Revenue and order volume over time.',
            icon: 'chart-line',
            component: new ExtensionComponent('@fleetbase/storefront-engine', 'widget/revenue-trend'),
            grid_options: { w: 6, h: 10, minW: 5, minH: 9 },
            category: 'Analytics',
            default: true,
        }),
        new Widget({
            id: 'storefront-top-products-widget',
            name: 'Top Products',
            description: 'Best-selling products by revenue.',
            icon: 'ranking-star',
            component: new ExtensionComponent('@fleetbase/storefront-engine', 'widget/top-products'),
            grid_options: { w: 6, h: 10, minW: 5, minH: 9 },
            category: 'Analytics',
            default: true,
        }),
        new Widget({
            id: 'storefront-orders-widget',
            name: 'Storefront Orders',
            description: 'Recent Storefront orders.',
            icon: 'bag-shopping',
            component: new ExtensionComponent('@fleetbase/storefront-engine', 'widget/orders'),
            grid_options: { w: 12, h: 11, minW: 8, minH: 8 },
            options: { wrapperClass: 'bordered-classic' },
            category: 'Operations',
            default: true,
        }),
        new Widget({
            id: 'storefront-customer-insights-widget',
            name: 'Customer Insights',
            description: 'New and returning customer mix.',
            icon: 'chart-pie',
            component: new ExtensionComponent('@fleetbase/storefront-engine', 'widget/customer-insights'),
            grid_options: { w: 6, h: 9, minW: 5, minH: 8 },
            category: 'Analytics',
            default: true,
        }),
        new Widget({
            id: 'storefront-orders-by-status-widget',
            name: 'Order Status Mix',
            description: 'Distribution of Storefront orders by status.',
            icon: 'chart-column',
            component: new ExtensionComponent('@fleetbase/storefront-engine', 'widget/orders-by-status'),
            grid_options: { w: 6, h: 9, minW: 5, minH: 8 },
            category: 'Analytics',
            default: true,
        }),
        new Widget({
            id: 'storefront-metrics-widget',
            name: 'Storefront Metrics (Legacy)',
            description: 'Legacy Storefront order, customer, store, and earnings metrics.',
            icon: 'chart-line',
            component: new ExtensionComponent('@fleetbase/storefront-engine', 'widget/storefront-metrics'),
            grid_options: { w: 12, h: 4, minW: 8, minH: 4 },
            category: 'Legacy',
            default: false,
        }),
        new Widget({
            id: 'storefront-customers-widget',
            name: 'Storefront Customers',
            description: 'Recent Storefront customers.',
            icon: 'users',
            component: new ExtensionComponent('@fleetbase/storefront-engine', 'widget/customers'),
            grid_options: { w: 12, h: 11, minW: 8, minH: 8 },
            options: { wrapperClass: 'bordered-classic' },
            category: 'Operations',
            default: true,
        }),
    ]);

    widgetService.registerWidgets('dashboard', [createStorefrontKeyMetricsWidget()]);
}

const CLOUD_API_HOST = 'api.fleetbase.io';
const LAUNCH_TAGS = 'utm_campaign=launch&utm_source=console';

/**
 * Where "Launch App" goes. Fleetbase Cloud accounts sign in to the publishing service with the
 * account they're already using; a self-hosted install has no account there yet, so it starts at
 * the page that explains the service.
 */
export function launchAppUrl(apiHost) {
    const isCloud =
        String(apiHost ?? '')
            .replace(/^https?:\/\//, '')
            .replace(/\/.*$/, '') === CLOUD_API_HOST;
    if (!isCloud) {
        return `https://apphelm.fleetbase.io/storefront?${LAUNCH_TAGS}&utm_medium=sidebar_selfhosted`;
    }
    const next = encodeURIComponent(`/projects/new?app=storefront&resume=1&${LAUNCH_TAGS}&utm_medium=sidebar`);
    return `https://apphelm.fleetbase.io/api/v1/auth/fleetbase/start?intent=signin&next=${next}&${LAUNCH_TAGS}&utm_medium=sidebar`;
}

/** Registry the dock flyout reads Storefront's pages from (`engine:<header item id>`). */
export const STOREFRONT_PAGES_REGISTRY = 'engine:storefront';

/**
 * A store's pages in the dock flyout: one list, in the order of Storefront's own sidebar
 * (a section's `key` names `storefront.sidebar.sections.<key>`; this one has none). A page is
 * `[label key under storefront.sidebar, icon, route under console.storefront, ability that shows it]`.
 */
export const STOREFRONT_PAGE_SECTIONS = [
    {
        key: null,
        items: [
            ['dashboard', 'home', 'home', null],
            ['orders', 'file-invoice-dollar', 'orders', 'storefront see order'],
            ['products', 'box', 'products', 'storefront see product'],
            ['catalogs', 'book-open', 'catalogs', 'storefront see catalog'],
            ['customers', 'users', 'customers', 'storefront see user'],
            ['food-trucks', 'truck', 'food-trucks', 'storefront see food-truck'],
            ['promotions', 'bullhorn', 'promotions', 'storefront see promotions'],
            ['launch-app', 'rocket', null, null],
        ],
    },
];

/**
 * A store's settings pages, in the settings rail and the flyout's Settings section (as Fleet-Ops'):
 * `[id, icon, route under console.storefront, label key, group key under storefront.settings.sections]`.
 */
export const STOREFRONT_SETTINGS_PAGES = [
    ['general', 'store', 'settings.general', 'storefront.common.general', 'group-store'],
    ['branding', 'image', 'settings.branding', 'storefront.settings.sections.branding', 'group-store'],
    ['locations', 'map-marker-alt', 'settings.locations', 'storefront.settings.sections.locations-hours', 'group-store'],
    ['checkout', 'cart-shopping', 'settings.checkout', 'storefront.settings.sections.checkout-rules', 'group-selling'],
    ['gateways', 'cash-register', 'settings.gateways', 'storefront.settings.sections.payment-gateways', 'group-selling'],
    ['alerts', 'bell', 'settings.alerts', 'storefront.common.alerts', 'group-communication'],
    ['messages', 'comments', 'settings.messages', 'storefront.settings.sections.messages', 'group-communication'],
    ['notifications', 'bell-concierge', 'settings.notifications', 'storefront.settings.sections.notification-channels', 'group-communication'],
    ['api', 'code', 'settings.api', 'storefront.settings.sections.api-keys', 'group-developers'],
    ['app-review', 'user-check', 'settings.app-review', 'storefront.settings.sections.app-review', 'group-developers'],
];

/** A network's settings pages, as the store's; routes are under console.storefront.networks.index.network. */
export const NETWORK_SETTINGS_PAGES = [
    ['general', 'network-wired', 'settings.general', 'storefront.common.general', 'group-network'],
    ['branding', 'image', 'settings.branding', 'storefront.settings.sections.branding', 'group-network'],
    ['checkout', 'cart-shopping', 'settings.checkout', 'storefront.settings.sections.checkout-rules', 'group-selling'],
    ['gateways', 'cash-register', 'settings.gateways', 'storefront.settings.sections.payment-gateways', 'group-selling'],
    ['alerts', 'bell', 'settings.alerts', 'storefront.common.alerts', 'group-communication'],
    ['notifications', 'bell-concierge', 'settings.notifications', 'storefront.settings.sections.notification-channels', 'group-communication'],
    ['api', 'code', 'settings.api', 'storefront.settings.sections.api-keys', 'group-developers'],
    ['app-review', 'user-check', 'settings.app-review', 'storefront.settings.sections.app-review', 'group-developers'],
];

/**
 * Settings pages as flyout and rail items. A network's pass `routePrefix` for the network's routes
 * and `models` (its public id), since they share the network's dynamic segment.
 *
 * @param {Function} t Translate function
 * @param {Array} pages STOREFRONT_SETTINGS_PAGES or NETWORK_SETTINGS_PAGES
 * @param {Object} [options]
 * @param {String} [options.idPrefix]
 * @param {String} [options.routePrefix]
 * @param {Array} [options.models]
 * @param {String} [options.permission]
 */
export function buildSettingsPages(t, pages, { idPrefix = 'storefront:settings', routePrefix = 'console.storefront.', models, permission = 'storefront see settings' } = {}) {
    return pages.map(([id, icon, route, label, group], index) => ({
        id: `${idPrefix}:${id}`,
        title: translate(t, label),
        icon,
        route: `${routePrefix}${route}`,
        ...(models ? { models } : {}),
        permission,
        group: translate(t, `storefront.settings.sections.${group}`),
        priority: index,
        section: 'settings',
        _isPanelItem: true,
    }));
}

function translate(t, key) {
    if (typeof t !== 'function') {
        return key;
    }
    try {
        const text = t(key);
        return typeof text === 'string' && text && !text.startsWith('Missing translation') ? text : key;
    } catch {
        return key;
    }
}

/**
 * The store's pages as dock flyout menu panels.
 *
 * @param {Function} t Translate function
 * @param {Object} [options]
 * @param {String} [options.apiHost] for Launch App's address
 * @param {Function} [options.visible] shows the store sections (false while a network is open)
 * @param {Object} [options.counts] page key → count or function returning it (e.g. orders to confirm)
 */
export function buildStorefrontPagePanels(t, { apiHost, visible, counts = {} } = {}) {
    const pagePanels = STOREFRONT_PAGE_SECTIONS.map((section, sectionIndex) => ({
        title: section.key ? translate(t, `storefront.sidebar.sections.${section.key}`) : null,
        slug: `storefront-${section.key ?? 'home'}`,
        open: true,
        priority: sectionIndex,
        _isMenuPanel: true,
        ...(visible ? { visible } : {}),
        items: section.items.map(([key, icon, route, permission], index) => ({
            id: `storefront:${key}`,
            title: translate(t, `storefront.sidebar.${key}`),
            icon,
            ...(route ? { route: `console.storefront.${route}` } : { action: () => window.open(launchAppUrl(apiHost), '_blank', 'noopener'), external: true }),
            ...(permission ? { permission } : {}),
            ...(counts[key] !== undefined ? { count: counts[key] } : {}),
            priority: index,
            section: section.key ?? 'home',
            _isPanelItem: true,
        })),
    }));

    return [
        ...pagePanels,
        {
            title: translate(t, 'storefront.sidebar.settings'),
            slug: 'storefront-settings',
            open: true,
            priority: pagePanels.length,
            _isMenuPanel: true,
            ...(visible ? { visible } : {}),
            items: buildSettingsPages(t, STOREFRONT_SETTINGS_PAGES),
        },
    ];
}

/** Register a store's pages for the dock flyout; the engine replaces them with live ones once it loads. */
export function registerStorefrontPages(registryService, t, options) {
    if (!registryService || typeof registryService.register !== 'function') {
        return [];
    }
    const panels = buildStorefrontPagePanels(t, options);
    for (const panel of panels) {
        registryService.register(STOREFRONT_PAGES_REGISTRY, 'menu-panel', panel.slug, panel);
    }
    return panels;
}

const PALLET_ENGINE_COMPONENT = (name) => new ExtensionComponent('@fleetbase/storefront-engine', `product/${name}`);

/**
 * Storefront in Pallet: the tab on a product, its badge, menu and checklist entries, the list's view, column, filter
 * and bulk action, and the notes in its forms; the order sync's page, and what a store's order shows as a sales
 * order. Pallet knows nothing of stores; it draws what is registered here, and without Pallet nobody reads it. Every key is described in Pallet's `pallet-extensions` service.
 */
export function registerStorefrontInPallet(menuService, registryService, intl) {
    const key = (name) => `storefront.pallet.${name}`;
    const t = (name) => translate((one) => intl?.t(one), name);
    const isLinked = (product) => Boolean(product.storefront_product_uuid);
    const openLink = (host, products) => host.flow.sheet(PALLET_ENGINE_COMPONENT('pallet-link'), { products }, { width: 900, label: host.intl.t(key('link-to-storefront')) });

    menuService.registerMenuItem(
        'pallet:component:product:details',
        new MenuItem({ title: 'Storefront', slug: 'storefront', icon: 'store', priority: 60, component: PALLET_ENGINE_COMPONENT('pallet-tab') })
    );

    registryService.register('pallet:product', 'contribution', 'storefront', {
        badges: (product, t) => [isLinked(product) ? { text: t(key('linked-badge')), tone: 'pk-sky', dot: true } : { text: t(key('unlinked-badge')), tone: 'pk-neu' }],
        menu: (product, t, doc) => [
            { label: t(key(isLinked(product) ? 'storefront-link' : 'menu-link')), icon: 'store', run: () => (isLinked(product) ? doc.goTab('storefront') : openLink(doc, [product])) },
        ],
        views: (counts, t) => [{ id: 'storefront-unlinked', label: t(key('not-on-storefront')), count: counts.groups?.['storefront-unlinked'] }],
        columns: (t) => [
            {
                id: 'storefront',
                label: t(key('storefront')),
                hidden: true,
                cell: (product) => (isLinked(product) ? { text: t(key('linked')), tone: 'pk-ok' } : { text: t(key('unlinked-option')), muted: true }),
            },
        ],
        filters: (t, { is, one }) => [
            {
                key: 'storefront',
                label: t(key('storefront')),
                type: 'select',
                ops: is,
                params: one('storefront'),
                options: [
                    { value: 'linked', label: t(key('linked')) },
                    { value: 'unlinked', label: t(key('unlinked-option')) },
                ],
            },
        ],
        bulk: (t) => [{ label: t(key('link-to-storefront')), note: t(key('one-at-a-time')), icon: 'store', isSingle: true, run: (list, products) => openLink(list, products) }],
        exports: (t) => [['storefront', t(key('storefront-link'))]],
        activity: (t) => [{ id: 'storefront', label: t(key('storefront-sync')), icon: 'store' }],
        setup: (product, t, doc) => [
            {
                id: 'storefront',
                title: t(key('link-to-storefront')),
                note: t(key('optional')),
                isDone: isLinked(product),
                isOptional: true,
                label: t(key('link')),
                run: () => openLink(doc, [product]),
            },
        ],
        facts: (product, t, moment) => {
            const said = { adjust: 'gets-the-new-available-count', archive: 'linked-it-stops-selling-there' }[moment];
            return said ? [{ name: t(key('storefront')), text: t(key(isLinked(product) ? said : 'not-linked')), isMuted: !isLinked(product) }] : [];
        },
        optionDisplays: (t) => [
            {
                title: t(key('show-on-storefront-as')),
                label: t(key('how-storefront-shows-it')),
                choices: [
                    { id: 'swatch', label: t(key('swatch')), note: t(key('shown-as-swatches')) },
                    { id: 'select', label: t(key('select')), note: t(key('shown-as-a-select')) },
                    { id: 'pills', label: t(key('pills')), note: t(key('shown-as-pills')) },
                ],
            },
        ],
        slots: { edit: PALLET_ENGINE_COMPONENT('pallet-notes'), variants: PALLET_ENGINE_COMPONENT('pallet-notes') },
    });

    // Orders of stores: their sync is a page of Pallet's Orders menu, and what they are shows on the sales order.
    menuService.registerMenuItem(
        'engine:pallet',
        new MenuItem({
            title: t(key('storefront-sync')),
            description: t(key('sync-page')),
            slug: 'storefront-sync',
            view: 'storefront-sync',
            section: 'orders',
            icon: 'store',
            route: 'console.pallet.virtual',
            routeParams: ['orders', 'storefront-sync'],
            permission: 'storefront view store',
            component: PALLET_ENGINE_COMPONENT('pallet-sync'),
        })
    );

    const ofStore = (order) => order.ext?.storefront;
    registryService.register('pallet:sales-order', 'contribution', 'storefront', {
        badges: (order, say) => {
            const from = ofStore(order);
            return from
                ? [
                      {
                          paid: { text: say(key('paid')), tone: 'pk-ok' },
                          to_collect: { text: say(key('pays-on-delivery')), tone: 'pk-warn' },
                          refunded: { text: say(key('refunded')), tone: 'pk-neu' },
                      }[from.payment.state] ?? { text: say(key('not-paid')), tone: 'pk-warn' },
                  ]
                : [];
        },
        facts: (order, say) => (ofStore(order)?.store ? [{ text: say(key('from-store'), { store: ofStore(order).store }) }] : []),
        menu: (order, say, host) =>
            ofStore(order)
                ? [{ label: say(key('open-in-storefront')), icon: 'store', run: () => host.hostRouter.transitionTo('console.storefront.orders.index.view', ofStore(order).order.id) }]
                : [],
        columns: (say) => [
            {
                id: 'storefront',
                label: say(key('storefront-order')),
                hidden: true,
                cell: (order) => (ofStore(order)?.id ? { text: ofStore(order).id, mono: true } : { text: '—', muted: true }),
            },
        ],
        filters: (say) => [
            {
                key: 'storefront_sync',
                label: say(key('storefront-sync')),
                type: 'select',
                ops: [{ id: 'is', label: say(key('is')) }],
                params: (op, value) => ({ storefront_sync: value }),
                options: [
                    { value: 'conflict', label: say(key('has-a-conflict')) },
                    { value: 'synced', label: say(key('in-sync')) },
                ],
            },
        ],
        exports: (say) => [['storefront_order', say(key('storefront-order'))]],
        activity: (say) => [{ id: 'storefront', label: say(key('storefront-sync')), icon: 'store' }],
        slots: { conflict: PALLET_ENGINE_COMPONENT('pallet-sync-alert'), overview: PALLET_ENGINE_COMPONENT('pallet-sync-fields'), source: PALLET_ENGINE_COMPONENT('pallet-sync-source') },
    });

    registryService.register('pallet:category', 'contribution', 'storefront', {
        fields: (t) => [{ key: 'storefront_category_uuid', label: t(key('storefront-category')) }],
        facts: (category, t) => (category.storefront_category_uuid ? [{ name: t(key('storefront-mapping')), text: t(key('removed-storefront-categories-unchanged')) }] : []),
        slots: { editor: PALLET_ENGINE_COMPONENT('pallet-category') },
    });
}

export default {
    setupExtension(app, universe) {
        const menuService = universe.getService('menu');
        const registryService = universe.getService('registry');
        const widgetService = universe.getService('widget');
        const intlService = app.lookup('service:intl');

        // The trucks pages' and the network stores page's map views draw on this backdrop (Storefront::Truck::BackdropMap).
        if (typeof universe?.registerBackdrop === 'function') {
            universe.registerBackdrop(STOREFRONT_TRUCKS_BACKDROP, new ExtensionComponent('@fleetbase/storefront-engine', 'storefront/truck/backdrop-map'), {
                routes: STOREFRONT_TRUCKS_BACKDROP_ROUTES,
                keepAlive: false,
            });
        }

        // The store's pages for the canvas dock flyout, in collapsible sections like Fleet-Ops'.
        registerStorefrontPages(registryService, (key) => intlService?.t(key), { apiHost: app.lookup('service:fetch')?.host });

        registerStorefrontInPallet(menuService, registryService, intlService);

        // Register menu item in header
        menuService.registerHeaderMenuItem('Storefront', 'console.storefront', {
            icon: 'store',
            priority: 1,
            description: 'Online store management: products, orders, customers, and promotions.',
            shortcuts: [
                {
                    title: 'Products',
                    description: 'Manage your product catalogue, categories, and inventory.',
                    icon: 'box-open',
                    route: 'console.storefront.products',
                },
                {
                    title: 'Orders',
                    description: 'View and fulfil incoming storefront orders.',
                    icon: 'bag-shopping',
                    route: 'console.storefront.orders',
                },
                {
                    title: 'Customers',
                    description: 'Browse and manage your storefront customer accounts.',
                    icon: 'users',
                    route: 'console.storefront.customers',
                },
                {
                    title: 'Networks',
                    description: 'Connect and manage multi-store networks and marketplaces.',
                    icon: 'network-wired',
                    route: 'console.storefront.networks',
                },
                {
                    title: 'Catalogs',
                    description: 'Organise products into shareable catalogs.',
                    icon: 'book-open',
                    route: 'console.storefront.catalogs',
                },
                {
                    title: 'Promotions',
                    description: 'Create push notifications and promotional campaigns.',
                    icon: 'bullhorn',
                    route: 'console.storefront.promotions',
                },
            ],
        });

        registerWidgets(widgetService);

        // register component to views
        registryService.registerRenderableComponent('fleet-ops:component:order:details', new ExtensionComponent('@fleetbase/storefront-engine', 'storefront-order-summary'));
        registryService.registerRenderableComponent(
            'fleet-ops:template:operations:orders:new:entities-input',
            new ExtensionComponent('@fleetbase/storefront-engine', 'add-product-as-entity-button')
        );

        // Declare the registries extensions can add table columns, actions and
        // buttons to, e.g. `storefront:order:table:columns` or `storefront:order:details:menu`.
        universe
            .getService('universe/resource-view-service')
            ?.declare('storefront', ['campaign', 'customer', 'customer-segment', 'network-customer', 'network-order', 'network-store', 'order', 'promotion']);
    },
};
