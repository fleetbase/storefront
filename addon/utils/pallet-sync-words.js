import { screen } from './pallet-screen';

/** What the order sync says on its pages, in words. `T` reads one of Storefront's Pallet strings. */
const CONFLICTS = { oversold: 'pk-crit', edited: 'pk-warn', unlinked: 'pk-warn' };

export default class SyncWords {
    constructor(intl, f) {
        this.intl = intl;
        this.f = f;
    }

    /** A conflict's kind as a badge. */
    kind({ kind, is_canceled: isCanceled }) {
        const text = {
            oversold: this.intl.t('storefront.pallet.oversold'),
            edited: isCanceled ? this.intl.t('storefront.pallet.canceled-after-picking') : this.intl.t('storefront.pallet.edited-after-picking'),
            unlinked: this.intl.t('storefront.pallet.product-not-linked'),
        }[kind];
        return { text, tone: CONFLICTS[kind] };
    }

    event({ event, data }) {
        if (event === 'edited') {
            const changes = (data?.changes ?? []).filter((line) => line.pallet !== undefined);
            return changes.length === 1
                ? this.intl.t('storefront.pallet.edited-qty-from-to', { from: changes[0].pallet, to: changes[0].storefront })
                : changes.length
                  ? this.intl.t('storefront.pallet.edited-count-lines', { count: changes.length })
                  : this.intl.t('storefront.pallet.edited');
        }
        return {
            checkout: this.intl.t('storefront.pallet.checkout-started'),
            expired: this.intl.t('storefront.pallet.checkout-hold-expired'),
            paid: this.intl.t('storefront.pallet.paid'),
            placed: this.intl.t('storefront.pallet.placed'),
            canceled: this.intl.t('storefront.pallet.canceled'),
            resolved: this.intl.t('storefront.pallet.resolved'),
            shipped: this.intl.t('storefront.pallet.shipped'),
            delivered: this.intl.t('storefront.pallet.delivered'),
            undone: this.intl.t('storefront.pallet.shipment-undone'),
            failed: this.intl.t('storefront.pallet.sync'),
        }[event];
    }

    /** What came of it: `{ text, tone }`, with `number` when it made a sales order. */
    result({ result, data }) {
        const neutral = (text) => ({ text, tone: 'pk-neu' });
        const fine = (text) => ({ text, tone: 'pk-ok' });
        const money = () => this.f.money(data?.amount, data?.currency);
        switch (result) {
            case 'conflict':
                return {
                    text: {
                        oversold: this.intl.t('storefront.pallet.conflict-oversold'),
                        edited: this.intl.t('storefront.pallet.conflict-already-picked'),
                        unlinked: this.intl.t('storefront.pallet.conflict-product-not-linked'),
                    }[data?.kind],
                    tone: 'pk-crit',
                };
            case 'failed':
                return { text: this.intl.t('storefront.pallet.failed'), tone: 'pk-crit', title: data?.why };
            case 'held':
                return neutral(this.intl.t('storefront.pallet.held-count', { count: data?.units ?? 0 }));
            case 'nothing':
                return neutral(this.intl.t('storefront.pallet.nothing-free-to-hold'));
            case 'released':
                return neutral(this.intl.t('storefront.pallet.released-count', { count: data?.units ?? 0 }));
            case 'ended':
                return neutral(this.intl.t('storefront.pallet.let-go'));
            case 'waiting':
                return neutral(this.intl.t('storefront.pallet.waits-for-payment'));
            case 'applied':
                return fine(this.intl.t('storefront.pallet.applied'));
            case 'canceled':
                return neutral(this.intl.t('storefront.pallet.sales-order-canceled'));
            case 'not_created':
                return neutral(this.intl.t('storefront.pallet.not-created'));
            case 'sent':
                return fine(this.intl.t('storefront.pallet.sent-to-storefront'));
            case 'collect_at':
                return neutral(this.intl.t('storefront.pallet.driver-collects-at', { warehouse: data?.warehouse }));
            case 'second':
                return { ...fine(this.intl.t('storefront.pallet.ships-from-elsewhere')), title: data?.warehouse };
            case 'backorder':
                return neutral(this.intl.t('storefront.pallet.backordered-count', { count: data?.units ?? 0 }));
            case 'cancel':
                return neutral(data?.amount ? this.intl.t('storefront.pallet.canceled-amount-back', { amount: money() }) : this.intl.t('storefront.pallet.canceled'));
            case 'keep':
                return neutral(this.intl.t('storefront.pallet.storefront-changed-back'));
            case 'ask':
                return neutral(this.intl.t('storefront.pallet.customer-asked'));
            default:
                return neutral(this.intl.t('storefront.pallet.done'));
        }
    }

    /** How a conflict ended. */
    ending(how) {
        return {
            second: this.intl.t('storefront.pallet.shipped-from-another-warehouse'),
            backorder: this.intl.t('storefront.pallet.backordered'),
            cancel: this.intl.t('storefront.pallet.canceled-and-refunded'),
            apply: this.intl.t('storefront.pallet.applied-to-pallet'),
            keep: this.intl.t('storefront.pallet.kept-pallet'),
            linked: this.intl.t('storefront.pallet.product-linked'),
            in_stock: this.intl.t('storefront.pallet.stock-came-in'),
            same_again: this.intl.t('storefront.pallet.changed-back-on-storefront'),
            canceled: this.intl.t('storefront.pallet.order-canceled'),
        }[how];
    }

    /** How money goes back, or is asked for. */
    method(method, label) {
        return {
            refund: label ? this.intl.t('storefront.pallet.back-to-method', { method: label }) : this.intl.t('storefront.pallet.back-the-way-it-was-paid'),
            store_credit: this.intl.t('storefront.pallet.as-store-credit'),
            cod_update: this.intl.t('storefront.pallet.off-what-the-driver-collects'),
            payment_link: this.intl.t('storefront.pallet.by-a-payment-link'),
            collect: this.intl.t('storefront.pallet.collected-on-delivery'),
        }[method];
    }

    payment(state) {
        return (
            {
                paid: { text: this.intl.t('storefront.pallet.paid'), tone: 'pk-ok pk-dot' },
                refunded: { text: this.intl.t('storefront.pallet.refunded'), tone: 'pk-neu' },
                partially_refunded: { text: this.intl.t('storefront.pallet.part-refunded'), tone: 'pk-warn' },
                to_collect: { text: this.intl.t('storefront.pallet.pays-on-delivery'), tone: 'pk-warn' },
                balance_due: { text: this.intl.t('storefront.pallet.balance-due'), tone: 'pk-warn' },
            }[state] ?? { text: this.intl.t('storefront.pallet.not-paid'), tone: 'pk-warn' }
        );
    }
}

/** Opens a conflict beside what shows it. */
export const openConflict = (host, uuid) => host.flow.sheet(screen('pallet-sync-conflict'), { uuid }, { width: 780, label: host.intl.t('storefront.pallet.resolve-a-conflict') });
