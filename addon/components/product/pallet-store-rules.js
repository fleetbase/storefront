import PalletScreen from '../../utils/pallet-screen';

/** The rules a store's orders come by: `@with` is `{ rules, onChange(key, value), disabled }`. */
export default class ProductPalletStoreRulesComponent extends PalletScreen {
    get rows() {
        const { rules } = this.args.with;
        return [
            { key: 'reserve', label: this.intl.t('storefront.pallet.reserve-at-checkout'), note: this.intl.t('storefront.pallet.holds-stock-while-the-customer-pays'), isMinutes: true },
            { key: 'create_on', label: this.intl.t('storefront.pallet.create-the-sales-order'), note: this.intl.t('storefront.pallet.on-paid-or-on-placed-for'), isChoice: true },
            { key: 'convert', label: this.intl.t('storefront.pallet.turn-checkout-holds-into-order-holds'), note: this.intl.t('storefront.pallet.no-gap-between-payment-and-allocation') },
            { key: 'edits', label: this.intl.t('storefront.pallet.apply-storefront-edits'), note: this.intl.t('storefront.pallet.until-picking-starts-after-raise-a') },
            { key: 'status_back', label: this.intl.t('storefront.pallet.send-status-back'), note: this.intl.t('storefront.pallet.shipped-with-tracking-delivered-with-proof') },
            { key: 'push', label: this.intl.t('storefront.pallet.push-availability'), note: this.intl.t('storefront.pallet.in-or-out-of-stock-on') },
        ].map((row) => ({ ...row, isOn: rules[row.key] }));
    }

    toggle = (row) => this.args.with.onChange(row.key, !row.isOn);

    setMinutes = (event) => {
        const minutes = Math.min(1440, Math.max(1, parseInt(event.target.value, 10) || 30));
        event.target.value = minutes;
        this.args.with.onChange('hold_minutes', minutes);
    };

    setWhen = (event) => this.args.with.onChange('create_on', event.target.value);
}
