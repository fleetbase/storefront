import PalletScreen from '../../utils/pallet-screen';

/** What stays in step between a product and its Storefront product. `@rules`, `@available`, `@onToggle(key, isOn)`. */
export default class ProductPalletRulesComponent extends PalletScreen {
    get rows() {
        const { rules = {}, available } = this.args.with;
        return [
            {
                key: 'push_availability',
                label: this.intl.t('storefront.pallet.push-availability'),
                note:
                    available === undefined
                        ? this.intl.t('storefront.pallet.available-quantity-per-store')
                        : this.intl.t('storefront.pallet.shoppers-see-count-now', { count: this.f.num(available) }),
            },
            { key: 'hide_when_out', label: this.intl.t('storefront.pallet.hide-when-out-of-stock'), note: this.intl.t('storefront.pallet.storefront-shows-it-as-unavailable-at') },
            { key: 'reserve_on_order', label: this.intl.t('storefront.pallet.reserve-on-storefront-order'), note: this.intl.t('storefront.pallet.holds-stock-until-the-order-is') },
            { key: 'push_price', label: this.intl.t('storefront.pallet.push-price'), note: this.intl.t('storefront.pallet.the-pallet-price-overwrites-storefront') },
            { key: 'push_images', label: this.intl.t('storefront.pallet.push-images-and-description'), note: this.intl.t('storefront.pallet.pallet-is-the-source') },
        ].map((row) => ({ ...row, isOn: Boolean(rules?.[row.key]) }));
    }
}
