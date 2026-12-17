import PalletScreen from '../../utils/pallet-screen';

/** The short Storefront notes in Pallet's product screens: beside the variants and in the edit form. `@with.at` says which. */
export default class ProductPalletNotesComponent extends PalletScreen {
    get doc() {
        return this.args.doc;
    }

    get product() {
        return this.args.subject ?? this.doc?.record;
    }
}
