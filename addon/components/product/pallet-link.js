import PalletScreen, { screen, tracked } from '../../utils/pallet-screen';

/**
 * Links products to Storefront, one after the other: find the Storefront product or create it, map the variants, choose
 * what stays in step.
 */
export default class ProductPalletLinkComponent extends PalletScreen {
    @tracked index = 0;
    @tracked step = 0;
    @tracked state = null;
    @tracked product = null;
    @tracked store = '';
    @tracked query = '';
    @tracked found = null;
    @tracked isSearching = false;
    /** The Storefront product being linked, or null while a new one is being made. */
    @tracked target = null;
    @tracked isNew = false;
    @tracked isMove = false;
    @tracked guesses = null;
    @tracked map = {};
    @tracked rules = {};
    @tracked choices = null;
    @tracked draft = {};
    @tracked result = null;
    @tracked linked = 0;
    mapComponent = screen('pallet-map');
    rulesComponent = screen('pallet-rules');
    #timer = null;

    constructor() {
        super(...arguments);
        this.start();
        this.args.guard?.(() =>
            this.step > 0 && this.step < 3
                ? {
                      title: this.intl.t('storefront.pallet.leave-without-linking'),
                      body: this.intl.t('storefront.pallet.nothing-has-been-sent-to-storefront'),
                      accept: this.intl.t('storefront.pallet.leave'),
                  }
                : null
        );
    }

    get queue() {
        const { products, product } = this.args.with;
        return products?.length ? products : [product];
    }

    get current() {
        return this.queue[this.index];
    }

    get path() {
        return `products/${this.current.public_id}`;
    }

    get hasNext() {
        return this.index < this.queue.length - 1;
    }

    get steps() {
        return [this.intl.t('storefront.pallet.find-or-create'), this.intl.t('storefront.pallet.map'), this.intl.t('storefront.pallet.rules'), this.intl.t('storefront.pallet.linked')];
    }

    get title() {
        return this.isNew && this.step === 2 ? this.intl.t('storefront.pallet.create-in-storefront') : this.intl.t('storefront.pallet.link-to-storefront');
    }

    get sub() {
        const place = this.queue.length > 1 ? this.intl.t('storefront.pallet.at-of-count', { at: this.index + 1, count: this.queue.length }) : null;
        const what =
            this.step === 1
                ? this.intl.t('storefront.pallet.map-count-variants', { count: this.variants.length })
                : this.isNew && this.step === 2
                  ? this.intl.t('storefront.pallet.creates-a-storefront-product-and-links')
                  : this.current.name;
        return [what, place].filter(Boolean).join(' · ');
    }

    async start() {
        const id = this.args.with.products?.[this.index]?.public_id ?? this.args.with.product.public_id;
        const [state, body] = await Promise.all([
            this.read('state', () => this.stores.get(`products/${id}`)),
            this.read('product', async () => ((found) => found.product ?? found)(await this.api.get(`products/${id}`))),
        ]);
        if (!state?.installed || !body || this.isDestroying) {
            return;
        }

        // A first link starts with sold-out products hidden, as shoppers expect.
        this.rules = state.linked ? { ...state.rules } : { ...state.rules, hide_when_out: true };
        const { find } = this.args.with;
        if (!this.store && find) {
            this.store = find.store;
            this.query = find.query ?? '';
        }
        if (!this.store) {
            // The likeliest store sells the most; one in the same currency goes first, unless it sells nothing yet.
            const weight = (store) => (store.products > 0 ? 2 : 0) + (store.products > 0 && store.currency === body.currency ? 1 : 0);
            this.store = [...state.stores].sort((one, other) => weight(other) - weight(one) || (other.products ?? 0) - (one.products ?? 0))[0]?.uuid ?? '';
        }
        this.search();
    }

    /* ── 1 · Find or create ─────────────────────────────────────────────── */

    get storeList() {
        return this.state?.stores ?? [];
    }

    get storeRow() {
        return this.storeList.find((store) => store.uuid === this.store) ?? null;
    }

    search = async () => {
        if (!this.store) {
            return;
        }
        this.isSearching = true;
        await this.read('found', () => this.stores.get(`${this.path}/search`, { store: this.store, query: this.query.trim() }));
        if (!this.isDestroying) {
            this.isSearching = false;
        }
    };

    pickStore = (event) => {
        this.store = event.target.value;
        this.choices = null;
        this.search();
    };

    type = (event) => {
        this.query = event.target.value;
        clearTimeout(this.#timer);
        this.#timer = setTimeout(() => !this.isDestroying && this.search(), 250);
    };

    get rows() {
        return (this.found?.products ?? []).map((row) => ({
            ...row,
            badge: row.linked_to
                ? { text: this.intl.t('storefront.pallet.linked-elsewhere'), tone: 'pk-warn' }
                : row.match === 'sku'
                  ? { text: this.intl.t('storefront.pallet.same-sku'), tone: 'pk-ok pk-dot' }
                  : { text: this.intl.t('storefront.pallet.name-only'), tone: 'pk-neu' },
        }));
    }

    link = (row) => {
        if (row.linked_to) {
            this.askConflict(row, row.linked_to);
            return;
        }
        this.take(row, false);
    };

    askConflict(target, holder) {
        this.flow.dialog(
            screen('pallet-conflict'),
            { target, holder },
            {
                width: 600,
                label: this.intl.t('storefront.pallet.already-linked'),
                onClose: (answer) => {
                    if (answer === 'move') {
                        this.take(target, true);
                    } else if (answer === 'create') {
                        this.makeNew();
                    } else {
                        this.go(0);
                    }
                },
            }
        );
    }

    async take(target, isMove) {
        this.target = target;
        this.isNew = false;
        this.isMove = isMove;
        await this.loadMap(target.uuid);
        this.go(this.variants.length ? 1 : 2);
    }

    makeNew = async () => {
        const { product } = this;
        this.target = null;
        this.isNew = true;
        this.isMove = false;
        this.draft = {
            name: product.name,
            sku: product.sku ?? '',
            price: this.f.toMajor(Number(product.unit_price) > 0 ? product.unit_price : null),
            category_uuid: '',
            description: product.description ?? '',
            catalogs: [],
            publish: true,
            images: Boolean(product.photo_uuid),
        };
        this.read('choices', () => this.stores.get(`${this.path}/choices`, { store: this.store }));
        await this.loadMap(null);
        this.map = Object.fromEntries(this.variants.map((variant) => [variant.uuid, 'create']));
        this.go(this.variants.length ? 1 : 2);
    };

    /* ── 2 · Map ────────────────────────────────────────────────────────── */

    get variants() {
        return this.guesses?.variants ?? [];
    }

    async loadMap(target) {
        this.guesses = null;
        if (this.product?.variant_count) {
            await this.read('guesses', () => this.stores.get(`${this.path}/variants`, { storefront_product: target }));
        }
        this.map = Object.fromEntries(this.variants.map((variant) => [variant.uuid, variant.mapped ?? variant.suggested ?? null]));
    }

    setMap = (changes) => {
        this.map = { ...this.map, ...changes };
        this.error = null;
    };

    get unmapped() {
        return Object.values(this.map).filter((option) => !option).length;
    }

    /* ── 3 · Rules, and the product to create ───────────────────────────── */

    toggleRule = (key, isOn) => {
        this.rules = { ...this.rules, [key]: isOn };
    };

    get hasPrice() {
        return Number(this.product?.unit_price) > 0;
    }

    get currency() {
        return this.product?.currency ?? this.storeRow?.currency;
    }

    get isOddCurrency() {
        return this.storeRow?.currency && this.currency && this.storeRow.currency !== this.currency;
    }

    get catalogs() {
        return (this.choices?.catalogs ?? []).map((catalog) => ({
            ...catalog,
            categories: catalog.categories.map((category) => ({ ...category, isOn: this.draft.catalogs?.includes(category.uuid) })),
        }));
    }

    toggleCatalog = (uuid) => {
        const { catalogs } = this.draft;
        this.put('draft', 'catalogs', catalogs.includes(uuid) ? catalogs.filter((category) => category !== uuid) : [...catalogs, uuid]);
    };

    get canSave() {
        return !this.isNew || (this.draft.name?.trim() && this.draft.sku?.trim() && this.f.toMinor(this.draft.price) > 0);
    }

    save = async (event) => {
        event?.preventDefault();
        if (this.step !== 2 || !this.canSave) {
            return;
        }

        const { draft, rules, map } = this;
        const state = this.isNew
            ? await this.act('save', () =>
                  this.stores.post(`${this.path}/create`, {
                      store: this.store,
                      name: draft.name.trim(),
                      sku: draft.sku.trim(),
                      price: this.f.toMinor(draft.price),
                      category_uuid: draft.category_uuid || null,
                      description: draft.description,
                      catalog_categories: draft.catalogs,
                      publish: draft.publish,
                      images: draft.images,
                      rules,
                      map,
                  })
              )
            : await this.act('save', () => this.stores.post(`${this.path}/link`, { storefront_product: this.target.uuid, rules, map, move: this.isMove }));

        if (state) {
            this.result = state;
            this.linked += 1;
            this.step = 3;
            this.api.changed('products', 'reservations');
        } else if (this.refusal?.conflict) {
            // Someone linked it in the meantime.
            this.error = null;
            this.askConflict(this.target, this.refusal.conflict);
        }
    };

    /* ── 4 · Linked ─────────────────────────────────────────────────────── */

    get outcome() {
        const { result } = this;
        return [
            { label: this.intl.t('storefront.pallet.linked-to'), value: result.product?.name, mono: result.product?.sku },
            { label: this.intl.t('storefront.pallet.store'), value: [result.store?.name, result.store?.currency].filter(Boolean).join(' · ') },
            {
                label: this.intl.t('storefront.pallet.shoppers-see'),
                value: result.rules.push_availability
                    ? this.intl.t('storefront.pallet.count-available', { count: this.f.num(result.available) })
                    : this.intl.t('storefront.pallet.availability-is-not-pushed'),
            },
            { label: this.intl.t('storefront.pallet.catalogs'), value: result.catalogs?.map((catalog) => catalog.name).join(', ') || this.intl.t('storefront.pallet.in-none-yet-add-it-in') },
            this.variants.length && {
                label: this.intl.t('storefront.pallet.variants'),
                value: this.intl.t('storefront.pallet.mapped-of-count-mapped', { mapped: this.variants.length - this.unmapped, count: this.variants.length }),
            },
        ].filter(Boolean);
    }

    nextProduct = () => {
        this.index += 1;
        Object.assign(this, {
            step: 0,
            state: null,
            product: null,
            query: '',
            found: null,
            target: null,
            isNew: false,
            isMove: false,
            guesses: null,
            map: {},
            choices: null,
            result: null,
            error: null,
        });
        this.start();
    };

    skip = () => (this.hasNext ? this.nextProduct() : this.args.close());

    finish = () => {
        this.flow.toast(this.intl.t('storefront.pallet.count-products-linked-to-storefront', { count: this.linked }));
        this.args.close(this.result);
    };

    go = (step) => {
        this.error = null;
        this.step = step;
    };

    back = () => this.go(this.step === 2 && this.variants.length ? 1 : 0);
    goTo = (step) => (step === 1 && !this.variants.length ? null : this.go(step));
}
