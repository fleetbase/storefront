import { format, isValid } from 'date-fns';
import formatCurrency from '@fleetbase/ember-ui/utils/format-currency';

/** Money in minor units, in the promotion's currency, as the table's money columns show it. */
function money(intl, amount, currency) {
    return formatCurrency(amount ?? 0, currency ?? 'USD');
}

/**
 * What a promotion gives and to whom, in a line: "₮10,000 off · 1 use per customer",
 * "Whole store · min ₮20,000", "3 products · min 2 items". At most three parts.
 *
 * @param {Object} promotion
 * @param {Object} intl The intl service
 * @returns {String}
 */
export function promotionSummary(promotion, intl) {
    if (!promotion || !intl) {
        return '';
    }

    const parts = [];
    const currency = promotion.currency;
    const applies = promotion.applies_to ?? {};

    if (promotion.type === 'fixed_amount' && promotion.value) {
        parts.push(intl.t('storefront.promotions.card.amount-off', { amount: money(intl, promotion.value, currency) }));
    } else if (promotion.type === 'bogo') {
        const bogo = promotion.bogo_config ?? {};
        parts.push(intl.t('storefront.promotions.card.bogo-summary', { buy: bogo.buy_quantity ?? 1, get: bogo.get_quantity ?? 1 }));
    }

    if (promotion.first_order_only) {
        parts.push(intl.t('storefront.promotions.card.first-order'));
    }

    if (applies.products?.length) {
        parts.push(intl.t('storefront.promotions.card.products-count', { count: applies.products.length }));
    } else if (applies.categories?.length) {
        parts.push(intl.t('storefront.promotions.card.categories-count', { count: applies.categories.length }));
    } else {
        parts.push(intl.t('storefront.promotions.card.whole-store'));
    }

    if (promotion.min_subtotal) {
        parts.push(intl.t('storefront.promotions.card.min-spend', { amount: money(intl, promotion.min_subtotal, currency) }));
    }

    if (promotion.min_items) {
        parts.push(intl.t('storefront.promotions.card.min-items', { count: promotion.min_items }));
    }

    if (promotion.usage_limit_per_customer) {
        parts.push(intl.t('storefront.promotions.card.per-customer', { count: promotion.usage_limit_per_customer }));
    }

    return parts.slice(0, 3).join(' · ');
}

/** A day, with its year only when it is not this year's. */
function day(date) {
    return format(date, date.getFullYear() === new Date().getFullYear() ? 'd MMM' : 'd MMM yyyy');
}

/**
 * When a promotion runs, in a few words: "1 Dec – 31 Dec", "From 1 Dec", "Until 31 Dec" or "Always".
 *
 * @param {Object} promotion
 * @param {Object} intl The intl service
 * @returns {String}
 */
export function promotionRuns(promotion, intl) {
    const from = promotion?.starts_at && isValid(promotion.starts_at) ? day(promotion.starts_at) : null;
    const until = promotion?.ends_at && isValid(promotion.ends_at) ? day(promotion.ends_at) : null;

    if (from && until) {
        return `${from} – ${until}`;
    }

    if (from) {
        return intl.t('storefront.promotions.card.from', { date: from });
    }

    if (until) {
        return intl.t('storefront.promotions.card.until', { date: until });
    }

    return intl.t('storefront.promotions.card.always');
}

/** Each lifecycle status's tone: the chip's colour. */
export const PROMOTION_STATUS_TONES = {
    active: 'ok',
    scheduled: 'info',
    paused: 'warn',
    ended: 'muted',
    draft: 'muted',
    // A campaign's send, and a redemption's hold on its discount.
    sending: 'info',
    sent: 'ok',
    canceled: 'muted',
    reserved: 'warn',
    redeemed: 'ok',
    released: 'muted',
};

export default promotionSummary;
