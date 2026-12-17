import PalletScreen from './pallet-screen';
import SyncWords, { openConflict } from './pallet-sync-words';

/** What a sales order's document shows of the Storefront order behind it, field by field. `ext.storefront` has it all. */
export default class PalletSyncOrder extends PalletScreen {
    words = new SyncWords(this.intl, this.f);

    get sales() {
        return this.args.subject;
    }

    get ext() {
        return this.sales?.ext?.storefront;
    }

    /* ── Field by field ─────────────────────────────────────────────────── */

    get fields() {
        const { ext, f } = this;
        const names = {
            lines: this.intl.t('storefront.pallet.lines-and-quantities'),
            ship_to: this.intl.t('storefront.pallet.ship-to'),
            status: this.intl.t('storefront.pallet.status'),
            tracking: this.intl.t('storefront.pallet.tracking'),
            payment: this.intl.t('storefront.pallet.payment'),
        };
        const said = {
            backordered: this.intl.t('storefront.pallet.backordered'),
            shipped: this.intl.t('storefront.pallet.shipped'),
            partly_shipped: this.intl.t('storefront.pallet.partly-shipped'),
            delivered: this.intl.t('storefront.pallet.delivered'),
            partly_delivered: this.intl.t('storefront.pallet.partly-delivered'),
            not_shipped: this.intl.t('storefront.pallet.not-shipped'),
        };
        const state = (row) => {
            if (row.field === 'payment') {
                return this.words.payment(row.state);
            }
            if (row.is_open) {
                return { text: this.intl.t('storefront.pallet.conflict'), tone: 'pk-crit' };
            }
            if (row.state === 'failed') {
                return { text: this.intl.t('storefront.pallet.failed'), tone: 'pk-crit' };
            }
            if (row.field === 'lines') {
                return ext.is_started
                    ? { text: this.intl.t('storefront.pallet.picking-started'), tone: 'pk-neu' }
                    : { text: this.intl.t('storefront.pallet.applies-until-picking'), tone: 'pk-info' };
            }
            if (row.field === 'tracking' && row.state === 'on_ship') {
                return { text: this.intl.t('storefront.pallet.on-ship'), tone: 'pk-neu' };
            }
            return { text: said[row.text] ?? this.intl.t('storefront.pallet.in-sync'), tone: 'pk-ok' };
        };
        return ext.fields.map((row) => ({
            name: names[row.field],
            way: row.way === 'in' ? this.intl.t('storefront.pallet.storefront-pallet') : this.intl.t('storefront.pallet.pallet-storefront'),
            at: f.when(row.at),
            state: state(row),
        }));
    }

    /* ── The order on Storefront ────────────────────────────────────────── */

    get facts() {
        const { ext, f } = this;
        const { payment, holds } = ext;
        return [
            { label: this.intl.t('storefront.pallet.store'), value: [ext.store, ext.network].filter(Boolean).join(' · ') },
            { label: this.intl.t('storefront.pallet.order'), value: ext.order.id, title: `${ext.order.id} · ${f.when(ext.order.at)}` },
            { label: this.intl.t('storefront.pallet.customer'), value: ext.customer ?? this.intl.t('storefront.pallet.no-customer') },
            {
                label: this.intl.t('storefront.pallet.payment'),
                value: [f.money(payment.amount, payment.currency), payment.method].filter(Boolean).join(' · '),
            },
            {
                label: this.intl.t('storefront.pallet.delivery'),
                value: ext.is_pickup
                    ? this.intl.t('storefront.pallet.picked-up-by-the-customer')
                    : ext.ship_by
                      ? this.intl.t('storefront.pallet.by-when', { when: f.when(ext.ship_by) })
                      : this.intl.t('storefront.pallet.as-soon-as-possible'),
            },
            {
                label: this.intl.t('storefront.pallet.holds'),
                value: holds.checkout
                    ? this.intl.t('storefront.pallet.count-checkout-holds-order-holds', { count: holds.checkout })
                    : this.intl.t('storefront.pallet.count-held-for-the-order', { count: f.num(holds.order) }),
            },
        ];
    }

    openOrder = () => this.hostRouter.transitionTo('console.storefront.orders.index.view', this.ext.order.id);

    retry = async () => {
        if (await this.act('retry', () => this.stores.post(`sync/orders/${this.ext.order.uuid}`))) {
            this.api.changed('sales-orders');
        }
    };

    /* ── Conflicts ──────────────────────────────────────────────────────── */

    get conflicts() {
        return (this.ext?.conflicts ?? []).map((one) => ({
            ...one,
            badge: this.words.kind(one),
            text: {
                oversold: this.intl.t('storefront.pallet.paid-on-storefront-and-there-is'),
                edited: one.is_canceled
                    ? this.intl.t('storefront.pallet.canceled-on-storefront-after-picking-started')
                    : this.intl.t('storefront.pallet.changed-on-storefront-after-picking-started'),
                unlinked: this.intl.t('storefront.pallet.storefront-added-a-product-that-pallet'),
            }[one.kind],
        }));
    }

    open = (one) => openConflict(this, one.uuid);
}
