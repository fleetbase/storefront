import PalletScreen from '../../utils/pallet-screen';

/**
 * Which Storefront choice each variant is sold as. `@guesses` is what the server gave (variants, options), `@map` the
 * answer so far (`variant → option | "create" | null`), `@onMap(variant, option)`; `@isNew` when the Storefront
 * product is still to be made, so a variant is either created there or left out.
 */
export default class ProductPalletMapComponent extends PalletScreen {
    get rows() {
        const { guesses, map } = this.args.with;
        const taken = new Set(Object.values(map).filter((option) => option && option !== 'create'));
        return (guesses?.variants ?? []).map((variant) => {
            const choice = map[variant.uuid] ?? null;
            const isGuess = choice && choice !== 'create' && choice === variant.suggested;
            return {
                ...variant,
                choice,
                options: (guesses.options ?? []).map((option) => ({ ...option, isPicked: option.uuid === choice, isTaken: option.uuid !== choice && taken.has(option.uuid) })),
                isLoose: !choice,
                state:
                    choice === 'create'
                        ? { text: this.intl.t('storefront.pallet.new'), tone: 'pk-ok' }
                        : !choice
                          ? {
                                text: variant.uuid in map && this.args.with.isNew ? this.intl.t('storefront.pallet.left-out') : this.intl.t('storefront.pallet.no-match'),
                                tone: 'pk-warn pk-dot',
                            }
                          : isGuess
                            ? variant.match === 'sku'
                                ? { text: this.intl.t('storefront.pallet.by-sku'), tone: 'pk-ok pk-dot' }
                                : { text: this.intl.t('storefront.pallet.by-name-2'), tone: 'pk-info pk-dot' }
                            : choice === variant.mapped
                              ? { text: this.intl.t('storefront.pallet.mapped'), tone: 'pk-ok pk-dot' }
                              : { text: this.intl.t('storefront.pallet.chosen'), tone: 'pk-neu pk-dot' },
            };
        });
    }

    get loose() {
        return this.args.with.isNew ? [] : this.rows.filter((row) => row.isLoose);
    }

    get unmatched() {
        const taken = new Set(Object.values(this.args.with.map));
        return (this.args.with.guesses?.options ?? []).filter((option) => !taken.has(option.uuid));
    }

    get unmatchedNames() {
        return this.unmatched
            .slice(0, 4)
            .map((option) => option.label)
            .join(', ');
    }

    pick = (row, event) => this.args.with.onMap({ [row.uuid]: event.target.value || null });
    createAll = () => this.args.with.onMap(Object.fromEntries(this.loose.map((row) => [row.uuid, 'create'])));
}
