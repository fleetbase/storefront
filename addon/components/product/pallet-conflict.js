import PalletScreen from '../../utils/pallet-screen';

/** A Storefront product another Pallet product is linked to. Closes with `pick`, `create` or `move`. */
export default class ProductPalletConflictComponent extends PalletScreen {
    openHolder = () => {
        this.flow.closeAll();
        this.openRoute('catalog.products.index.details', this.args.with.holder.id);
    };
}
