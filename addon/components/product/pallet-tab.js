import PalletScreen, { openLink, screen, tracked } from '../../utils/pallet-screen';

const LOG_SHOWN = 5;
const STORES_SHOWN = 2;

/** What a product is linked to in Storefront, what stays in step, what shoppers see and what was sent. */
export default class ProductPalletTabComponent extends PalletScreen {
    @tracked state = null;
    @tracked guesses = null;
    @tracked map = null;
    @tracked isWholeLog = false;

    constructor() {
        super(...arguments);
        this.load();
        this.listen(['products', 'stock', 'reservations'], this.load);
    }

    get doc() {
        return this.args.doc;
    }

    get product() {
        return this.doc.record;
    }

    get path() {
        return `products/${this.doc.id}`;
    }

    load = async () => {
        const state = await this.read('state', () => this.stores.get(this.path));
        if (state?.product && this.doc.record.variant_count && !this.map) {
            this.loadMap();
        }
    };

    loadMap() {
        return this.read('guesses', () => this.stores.get(`${this.path}/variants`));
    }

    get isLinked() {
        return Boolean(this.state?.product);
    }

    mapComponent = screen('pallet-map');
    rulesComponent = screen('pallet-rules');

    link = () => openLink(this, [this.product]);

    /** Opens the store’s own page for the product, in the store it belongs to. */
    openStorefront = () => {
        const { product, store } = this.state;
        if (store?.public_id) {
            this.currentUser.setOption('activeStorefront', store.public_id);
        }
        this.hostRouter.transitionTo('console.storefront.products.index.index.edit', product.id);
    };

    took(state, text) {
        this.state = state;
        this.api.changed('products');
        if (text) {
            this.flow.toast(text);
        }
    }

    sync = async () => {
        const state = await this.act('sync', () => this.stores.post(`${this.path}/sync`));
        if (state) {
            this.took(state, state.log?.[0]?.message ?? this.intl.t('storefront.pallet.synced'));
        }
    };

    unlink = async () => {
        const holds = this.state.holds?.length ?? 0;
        const isSure = await this.flow.confirm({
            title: this.intl.t('storefront.pallet.unlink-from-storefront'),
            body: holds ? this.intl.t('storefront.pallet.storefront-keeps-the-product-but-its', { count: holds }) : this.intl.t('storefront.pallet.storefront-keeps-the-product-but-its-2'),
            accept: this.intl.t('storefront.pallet.unlink'),
            icon: 'link',
            danger: true,
        });
        if (isSure) {
            const state = await this.act('unlink', () => this.stores.post(`${this.path}/unlink`));
            if (state) {
                this.map = null;
                this.guesses = null;
                this.took(state, this.intl.t('storefront.pallet.unlinked-from-storefront'));
            }
        }
    };

    /* ── Rules ──────────────────────────────────────────────────────────── */

    saveRules = async (rules) => {
        const before = this.state;
        this.state = { ...before, rules: { ...before.rules, ...rules } };
        const state = await this.act('rules', () => this.stores.put(`${this.path}/rules`, { ...before.rules, ...rules }));
        this.state = state ?? before;
    };

    toggleRule = (key, isOn) => this.saveRules({ [key]: isOn });

    /** No warehouse in the list means every warehouse, so ticking the last one clears it. */
    toggleWarehouse = (row, event) => {
        const all = this.state.warehouses;
        const next = all.filter((place) => (place.uuid === row.uuid ? !place.is_counted : place.is_counted)).map((place) => place.uuid);
        if (!next.length) {
            this.error = this.intl.t('storefront.pallet.at-least-one-warehouse-has-to');
            event.target.checked = true;
            return null;
        }
        return this.saveRules({ warehouses: next.length === all.length ? [] : next });
    };

    setBuffer = (event) => this.saveRules({ buffer: Math.max(0, parseInt(event.target.value, 10) || 0) });

    /* ── What shoppers see ──────────────────────────────────────────────── */

    get countedNames() {
        const { warehouses = [] } = this.state;
        const counted = warehouses.filter((place) => place.is_counted);
        return counted.length === warehouses.length && counted.length > 2
            ? this.intl.t('storefront.pallet.all-count-warehouses', { count: counted.length })
            : counted.map((place) => place.name).join(', ');
    }

    get listings() {
        const { state } = this;
        const { product, rules } = state;
        const shown = rules.push_availability ? this.f.num(state.available) : '—';
        const status = (catalog) => {
            if (product.status !== 'published') {
                return { text: this.f.label(product.status ?? 'draft'), tone: 'pk-neu' };
            }
            if (catalog.status && catalog.status !== 'published') {
                return { text: this.intl.t('storefront.pallet.catalog-not-published'), tone: 'pk-neu' };
            }
            return catalog.is_available && product.is_available
                ? { text: this.intl.t('storefront.pallet.available'), tone: 'pk-ok pk-dot' }
                : { text: this.intl.t('storefront.pallet.unavailable'), tone: 'pk-crit pk-dot' };
        };
        const catalogs = state.catalogs.length ? state.catalogs : [{ name: this.intl.t('storefront.pallet.in-no-catalog'), is_available: true, isNone: true }];
        return catalogs.map((catalog) => ({
            store: state.store?.name,
            catalog: catalog.category ? `${catalog.name} · ${catalog.category}` : catalog.name,
            shown,
            status: catalog.isNone ? { text: this.intl.t('storefront.pallet.not-listed'), tone: 'pk-neu' } : status(catalog),
        }));
    }

    get otherStores() {
        const rest = this.state.stores.filter((store) => store.uuid !== this.state.store?.uuid);
        return { shown: rest.slice(0, STORES_SHOWN), more: Math.max(0, rest.length - STORES_SHOWN) };
    }

    /* ── Variants ───────────────────────────────────────────────────────── */

    get mapping() {
        return this.map ?? Object.fromEntries((this.guesses?.variants ?? []).map((variant) => [variant.uuid, variant.mapped ?? null]));
    }

    setMap = (changes) => {
        this.error = null;
        this.map = { ...this.mapping, ...changes };
    };

    useGuesses = () =>
        this.setMap(Object.fromEntries(this.guesses.variants.filter((variant) => !this.mapping[variant.uuid] && variant.suggested).map((variant) => [variant.uuid, variant.suggested])));

    get hasGuesses() {
        return (this.guesses?.variants ?? []).some((variant) => variant.suggested && !this.mapping[variant.uuid]);
    }

    resetMap = () => {
        this.map = null;
    };

    saveMap = async () => {
        const state = await this.act('map', () => this.stores.put(`${this.path}/variants`, { map: this.map }));
        if (state) {
            this.map = null;
            this.loadMap();
            this.took(state, this.intl.t('storefront.pallet.variants-mapped'));
        }
    };

    /* ── Log and holds ──────────────────────────────────────────────────── */

    get log() {
        const names = {
            created: this.intl.t('storefront.pallet.created'),
            linked: this.intl.t('storefront.pallet.linked'),
            unlinked: this.intl.t('storefront.pallet.unlinked'),
            synced: this.intl.t('storefront.pallet.synced'),
            pushed: this.intl.t('storefront.pallet.pushed'),
            mapped: this.intl.t('storefront.pallet.variants-mapped'),
            rules: this.intl.t('storefront.pallet.rules-changed'),
        };
        const log = (this.state?.log ?? []).map((row) => ({ ...row, name: names[row.event] ?? this.f.label(row.event) }));
        return this.isWholeLog ? log : log.slice(0, LOG_SHOWN);
    }

    get hasMoreLog() {
        return (this.state?.log?.length ?? 0) > LOG_SHOWN;
    }

    toggleLog = () => {
        this.isWholeLog = !this.isWholeLog;
    };

    release = async (hold) => {
        if (
            await this.flow.confirm({
                title: this.intl.t('storefront.pallet.release-this-hold'),
                body: this.intl.t('storefront.pallet.count-units-go-back-to-available', { count: hold.quantity }),
                accept: this.intl.t('storefront.pallet.release'),
                icon: 'lock',
            })
        ) {
            if (await this.act('release', () => this.api.post(`inventory-reservations/${hold.id}/release`))) {
                this.api.changed('stock', 'reservations', 'products');
            }
        }
    };
}
