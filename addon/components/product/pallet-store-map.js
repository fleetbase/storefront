import PalletScreen, { screen, tracked } from '../../utils/pallet-screen';

/** Maps a store or a whole network to the warehouse its orders ship from, or moves a mapped one to another warehouse. */
export default class ProductPalletStoreMapComponent extends PalletScreen {
    @tracked choices = null;
    @tracked what = '';
    @tracked network = '';
    @tracked warehouse = '';
    @tracked rules = null;
    rulesComponent = screen('pallet-store-rules');

    constructor() {
        super(...arguments);
        this.load();
    }

    /** The mapping being changed; a store that has none yet only sets what is chosen first. */
    get row() {
        return this.args.with.row;
    }

    get isChange() {
        return Boolean(this.row?.uuid);
    }

    async load() {
        const choices = await this.read('choices', () => this.stores.get('sync/stores/choices'));
        if (!choices || this.isDestroying) {
            return;
        }
        this.rules = this.row?.rules ?? choices.defaults;
        this.warehouse = this.row?.warehouse?.uuid ?? (choices.warehouses.length === 1 ? choices.warehouses[0].uuid : '');
        this.what = this.row?.store ? `store:${this.row.store.uuid}` : '';
    }

    get store() {
        const [kind, uuid] = this.what.split(':');
        return kind === 'store' ? this.choices?.stores.find((store) => store.uuid === uuid) : null;
    }

    /** Networks the chosen store sells in. */
    get networks() {
        return (this.choices?.networks ?? []).filter((network) => this.store?.networks.includes(network.uuid));
    }

    get unlinked() {
        return this.store ? Math.max(0, this.store.products - this.store.linked) : 0;
    }

    get title() {
        return this.isChange ? this.intl.t('storefront.pallet.change-the-warehouse') : this.intl.t('storefront.pallet.map-a-store');
    }

    get sub() {
        return this.isChange
            ? [this.row.store?.name ?? this.intl.t('storefront.pallet.every-store'), this.row.network?.name].filter(Boolean).join(' · ')
            : this.intl.t('storefront.pallet.its-orders-from-now-on-become');
    }

    get canSave() {
        return Boolean(this.warehouse && (this.isChange || this.what));
    }

    setWhat = (event) => {
        this.what = event.target.value;
        this.network = '';
        this.error = null;
    };

    setNetwork = (event) => {
        this.network = event.target.value;
        this.error = null;
    };

    setWarehouse = (event) => {
        this.warehouse = event.target.value;
        this.error = null;
    };

    setRule = (key, value) => this.put('rules', key, value);

    save = async (event) => {
        event.preventDefault();
        const [kind, uuid] = this.what.split(':');
        const done = await this.act('save', () =>
            this.isChange
                ? this.stores.put(`sync/stores/${this.row.uuid}`, { warehouse_uuid: this.warehouse })
                : this.stores.post('sync/stores', {
                      store_uuid: kind === 'store' ? uuid : null,
                      network_uuid: kind === 'network' ? uuid : this.network || null,
                      warehouse_uuid: this.warehouse,
                      rules: this.rules,
                  })
        );
        if (done) {
            this.flow.toast(this.isChange ? this.intl.t('storefront.pallet.new-orders-ship-from-there') : this.intl.t('storefront.pallet.store-mapped'));
            this.api.changed('storefront-sync');
            this.args.close(done);
        }
    };
}
