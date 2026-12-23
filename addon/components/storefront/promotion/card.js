import Component from '@glimmer/component';
import { inject as service } from '@ember/service';
import promotionLifecycle from '@fleetbase/storefront-engine/utils/promotion-lifecycle';
import { promotionRuns } from '@fleetbase/storefront-engine/utils/promotion-summary';
import formatCurrency from '@fleetbase/ember-ui/utils/format-currency';

/**
 * A promotion on the shared card anatomy: what it gives, when it applies, how it is doing.
 */
export default class StorefrontPromotionCardComponent extends Component {
    @service intl;

    get promotion() {
        return this.args.promotion ?? this.args.resource;
    }

    /**
     * Row actions whose `isVisible` passes for this promotion, separators kept.
     */
    get menuItems() {
        const items = this.args.actions ?? [];

        return items.filter((item) => item.separator || typeof item.isVisible !== 'function' || item.isVisible(this.promotion));
    }

    get displayStatus() {
        return promotionLifecycle(this.promotion);
    }

    get valueLabel() {
        const promotion = this.promotion;

        switch (promotion?.type) {
            case 'percentage':
                return `${promotion.value ?? 0}%`;
            case 'fixed_amount':
                return formatCurrency(promotion.value ?? 0, promotion.currency ?? 'USD');
            case 'free_delivery':
                return this.intl.t('storefront.promotions.types.free_delivery');
            case 'bogo': {
                const bogo = promotion.bogo_config ?? {};
                return this.intl.t('storefront.promotions.card.bogo-summary', { buy: bogo.buy_quantity ?? 1, get: bogo.get_quantity ?? 1 });
            }
            default:
                return null;
        }
    }

    get triggerLabel() {
        const promotion = this.promotion;

        if (promotion?.first_order_only) {
            return this.intl.t('storefront.promotions.card.first-order');
        }

        if (promotion?.trigger === 'code') {
            return this.intl.t('storefront.promotions.card.with-code');
        }

        if (promotion?.min_subtotal) {
            return this.intl.t('storefront.promotions.card.cart-total-above', {
                amount: formatCurrency(promotion.min_subtotal, promotion.currency ?? 'USD'),
            });
        }

        return this.intl.t('storefront.promotions.triggers.automatic');
    }

    /** When it runs, as the table says it: "1 Dec – 31 Dec", "From 1 Dec" or "Always". */
    get windowLabel() {
        return promotionRuns(this.promotion, this.intl);
    }

    get targetsLabel() {
        const applies = this.promotion?.applies_to ?? {};
        const parts = [];

        if (applies.products?.length) {
            parts.push(this.intl.t('storefront.promotions.card.products-count', { count: applies.products.length }));
        }

        if (applies.categories?.length) {
            parts.push(this.intl.t('storefront.promotions.card.categories-count', { count: applies.categories.length }));
        }

        return parts.length ? parts.join(' · ') : this.intl.t('storefront.promotions.card.whole-store');
    }
}
