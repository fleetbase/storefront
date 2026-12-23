import PalletScreen, { tracked } from '../../utils/pallet-screen';

const KEY = 'storefront_category_uuid';

/** The store category a Pallet category stands for, in Pallet's category manager. `@with`: `draft`, `put(key, value)`. */
export default class ProductPalletCategoryComponent extends PalletScreen {
    @tracked categories = null;
    @tracked picked = null;

    constructor() {
        super(...arguments);
        this.read('categories', async () => (await this.stores.get('categories')).categories);
    }

    get value() {
        return this.args.with.draft[KEY];
    }

    get storeNames() {
        return [...new Set((this.categories ?? []).map((category) => category.store))];
    }

    get store() {
        return this.categories?.find((category) => category.uuid === this.value)?.store ?? this.picked ?? this.storeNames[0];
    }

    get choices() {
        return (this.categories ?? []).filter((category) => category.store === this.store);
    }

    setStore = (event) => {
        this.picked = event.target.value;
        this.args.with.put(KEY, null);
    };

    setCategory = (event) => this.args.with.put(KEY, event.target.value || null);
}
