import buildRoutes from 'ember-engines/routes';

export default buildRoutes(function () {
    this.route('home', { path: '/' });
    this.route('products', function () {
        this.route('index', { path: '/' }, function () {
            this.route('index', { path: '/' }, function () {
                this.route('new');
                this.route('edit', { path: '/:public_id' });
            });
            // Under its own segment so a product id (`/products/:public_id`) never resolves as a category slug.
            this.route('category', { path: '/category/:slug' }, function () {
                this.route('new');
                this.route('edit', { path: '/:public_id' });
            });
        });
    });
    this.route('catalogs', function () {
        this.route('index', { path: '/' }, function () {
            this.route('edit', { path: '/:public_id' });
        });
    });
    this.route('customers', function () {
        this.route('index', { path: '/' }, function () {
            this.route('edit', { path: '/:public_id' });
            this.route('view', { path: '/:public_id' });
        });
    });
    this.route('orders', function () {
        this.route('index', { path: '/' }, function () {
            this.route('new');
            this.route('edit', { path: '/:public_id/edit' });
            this.route('view', { path: '/:public_id' }, function () {
                this.route('index', { path: '/' });
                this.route('virtual', { path: '/:slug' });
            });
        });
    });
    this.route('networks', function () {
        this.route('join', { path: '/join/:uri' });
        this.route('index', { path: '/' }, function () {
            this.route('network', { path: '/:public_id' }, function () {
                this.route('stores');
                this.route('store', { path: '/stores/:store_id' });
                this.route('trucks');
                this.route('customers');
                this.route('orders', function () {
                    this.route('new');
                    this.route('view', { path: '/:public_id' });
                });
                this.route('categories');
                this.route('promotions', function () {
                    this.route('index', { path: '/' });
                    this.route('campaigns');
                    this.route('segments');
                    this.route('redemptions');
                });
                this.route('settings', function () {
                    this.route('index', { path: '/' });
                    this.route('general');
                    this.route('branding');
                    this.route('checkout');
                    this.route('gateways');
                    this.route('notifications');
                    this.route('alerts');
                    this.route('api');
                    this.route('app-review');
                });
            });
        });
    });
    this.route('food-trucks', function () {
        this.route('index', { path: '/' }, function () {});
    });
    this.route('promotions', function () {
        this.route('index', { path: '/' });
        this.route('campaigns');
        this.route('segments');
        this.route('push-notifications');
        this.route('redemptions');
    });
    this.route('settings', function () {
        this.route('index', { path: '/' });
        this.route('general');
        this.route('branding');
        this.route('locations');
        this.route('checkout');
        this.route('gateways');
        this.route('notifications');
        this.route('alerts');
        this.route('messages');
        this.route('api');
        this.route('app-review');
    });
});
