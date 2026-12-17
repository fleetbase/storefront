import PalletScreen, { openLink, tracked } from '../../utils/pallet-screen';
import SyncWords from '../../utils/pallet-sync-words';

const LOOKS = 6;

/**
 * One conflict between a store and Pallet: what happened, what either side has, and the ways out of it. A way that moves
 * money names the amount and how it goes back, and asks once more before it does.
 */
export default class ProductPalletSyncConflictComponent extends PalletScreen {
    @tracked record = null;
    @tracked choice = null;
    @tracked settlement = null;
    @tracked wantsTold = true;
    @tracked message = '';
    @tracked isLonger = false;
    words = new SyncWords(this.intl, this.f);
    #looks = 0;

    constructor() {
        super(...arguments);
        this.load();
        this.listen(['products'], this.load);
        this.args.guard?.(() =>
            this.choice === 'ask' && this.message.trim()
                ? {
                      title: this.intl.t('storefront.pallet.leave-without-asking'),
                      body: this.intl.t('storefront.pallet.the-message-to-the-customer-has'),
                      accept: this.intl.t('storefront.pallet.leave'),
                  }
                : null
        );
    }

    load = async () => {
        const record = await this.read('record', () => this.stores.get(`sync/conflicts/${this.args.with.uuid}`));
        if (record && !this.isDestroying && !this.choices.some((one) => one.id === this.choice)) {
            this.choice = this.choices.find((one) => !one.refusal)?.id ?? null;
        }
        this.watch();
    };

    /** The last product was linked: its order is made in the background, which takes a moment. */
    watch() {
        if (this.isDestroying || this.record?.kind !== 'unlinked' || this.record.missing?.length) {
            return;
        }
        if (!this.isOpen) {
            this.#looks && this.api.changed('storefront-sync', 'sales-orders');
            this.#looks = 0;
        } else if (this.#looks < LOOKS) {
            this.#looks += 1;
            setTimeout(() => !this.isDestroying && this.load(), 1500);
        }
    }

    /* ── Head ───────────────────────────────────────────────────────────── */

    get order() {
        return this.record.order;
    }

    get isOpen() {
        return this.record?.status === 'open';
    }

    get kind() {
        return this.words.kind(this.record);
    }

    get title() {
        return this.record ? this.intl.t('storefront.pallet.kind-storefront-order', { kind: this.kind.text, order: this.order.id }) : this.intl.t('storefront.pallet.conflict');
    }

    get sub() {
        if (!this.record) {
            return null;
        }
        const { customer, total, currency, payment, edited_at: editedAt } = this.order;
        const { kind, lines } = this.record;
        const what = {
            oversold:
                lines?.length === 1
                    ? this.intl.t('storefront.pallet.count-name', { count: lines[0].ordered, name: lines[0].name })
                    : lines?.length
                      ? this.intl.t('storefront.pallet.count-lines-short', { count: lines.length })
                      : null,
            edited: editedAt ? this.intl.t('storefront.pallet.changed-when-on-storefront', { when: this.f.when(editedAt) }) : null,
        }[kind];
        const paid = kind === 'edited' ? null : payment && `${this.words.payment(payment.state).text} ${this.f.money(total, currency)}`;
        return [customer ?? this.intl.t('storefront.pallet.no-customer'), what, paid].filter(Boolean).join(' · ');
    }

    get stage() {
        const name = this.record.progress?.stage ?? this.record.sales_order?.stage;
        return name ? this.f.label(name) : null;
    }

    /* ── Oversold ───────────────────────────────────────────────────────── */

    get short() {
        return (this.record.lines ?? []).reduce((sum, line) => sum + (line.short ?? 0), 0);
    }

    get said() {
        const { lines, warehouse, sales_order: sales } = this.record;
        const names = lines.map((line) => line.name).join(', ');
        return this.intl.t('storefront.pallet.short-of-name-are-missing-at', { short: this.f.num(this.short), name: names, warehouse: warehouse ?? '—', number: sales.number });
    }

    get events() {
        const { f } = this;
        const currency = this.order.currency;
        return (this.record.events ?? []).map((event) => {
            const units = f.num(event.units);
            return {
                at: f.when(event.at),
                ...{
                    checkout: {
                        icon: 'lock',
                        tone: 'pk-t-info',
                        text: this.intl.t('storefront.pallet.checkout-started-units-held', { units }),
                        note: event.ends && this.intl.t('storefront.pallet.until-time', { time: f.time(event.ends) }),
                    },
                    expired: { icon: 'clock', tone: 'pk-t-warn', text: this.intl.t('storefront.pallet.hold-expired-units-released', { units }) },
                    taken: { icon: 'arrow-up', text: this.intl.t('storefront.pallet.number-allocated-units', { number: event.order?.number, units }), note: f.label(event.order?.channel) },
                    paid: { icon: 'store', tone: 'pk-t-warn', text: this.intl.t('storefront.pallet.paid-on-storefront'), note: f.money(this.order.total, currency) },
                    placed: { icon: 'store', tone: 'pk-t-warn', text: this.intl.t('storefront.pallet.placed-on-storefront'), note: f.money(this.order.total, currency) },
                    edited: { icon: 'pencil', tone: 'pk-t-warn', text: this.intl.t('storefront.pallet.changed-on-storefront') },
                }[event.kind],
            };
        });
    }

    get places() {
        const { f } = this;
        return this.record.lines.map((line) => ({
            ...line,
            title: this.intl.t('storefront.pallet.where-count-name-can-come-from', { count: f.num(line.short), name: line.name }),
            rows: [
                ...line.where.map((place) => ({
                    name: place.name,
                    free: f.num(place.free),
                    when: place.is_own
                        ? '—'
                        : place.free >= line.short
                          ? this.intl.t('storefront.pallet.ships-from-there')
                          : place.free > 0
                            ? this.intl.t('storefront.pallet.not-enough')
                            : '—',
                })),
                ...(line.incoming.length
                    ? line.incoming.map((po) => ({
                          name: this.intl.t('storefront.pallet.incoming-on-number', { number: po.order }),
                          free: f.num(po.units),
                          when: po.expected ? f.date(po.expected) : this.intl.t('storefront.pallet.no-date'),
                      }))
                    : [{ name: this.intl.t('storefront.pallet.incoming'), free: '0', when: this.intl.t('storefront.pallet.no-open-purchase-order') }]),
            ],
        }));
    }

    get wasExpired() {
        return !this.isLonger && this.record.map && !this.record.refusals?.rules && (this.record.events ?? []).some((event) => event.kind === 'expired');
    }

    get longer() {
        return Math.min(1440, (this.record.minutes ?? 30) + 15);
    }

    lengthen = async () => {
        if (await this.act('longer', () => this.stores.put(`sync/stores/${this.record.map}`, { rules: { hold_minutes: this.longer } }))) {
            this.flow.toast(this.intl.t('storefront.pallet.checkouts-hold-stock-for-count-minutes', { count: this.longer }));
            this.isLonger = true;
            this.api.changed('storefront-sync');
        }
    };

    /* ── Edited ─────────────────────────────────────────────────────────── */

    get fields() {
        const { record, f } = this;
        const { currency, payment } = this.order;
        const { progress } = record;
        const how = progress?.packed > 0 ? this.intl.t('storefront.pallet.packed') : progress?.picked > 0 ? this.intl.t('storefront.pallet.picked') : null;
        const row = (name, there, here, isSame) => ({ name, there, here, isSame, isOther: isSame === false });
        const back = payment.amount_refunded + payment.amount_credited;
        return [
            ...record.lines.map((line) =>
                row(line.name, f.num(line.storefront), [f.num(line.pallet), line.storefront === line.pallet ? null : how].filter(Boolean).join(' · '), line.storefront === line.pallet)
            ),
            row(
                this.intl.t('storefront.pallet.total'),
                f.money(record.totals.storefront, currency),
                f.money(record.totals.pallet, currency),
                record.totals.storefront === record.totals.pallet
            ),
            row(
                this.intl.t('storefront.pallet.ship-to'),
                record.ship_to.storefront ?? this.intl.t('storefront.pallet.picked-up'),
                record.ship_to.pallet ?? '—',
                record.ship_to.storefront === record.ship_to.pallet
            ),
            row(
                this.intl.t('storefront.pallet.paid'),
                back
                    ? this.intl.t('storefront.pallet.paid-back-given-back', { paid: f.money(payment.amount_paid, currency), back: f.money(back, currency) })
                    : f.money(payment.amount_paid, currency),
                '—',
                null
            ),
        ];
    }

    get question() {
        const count = this.record.progress?.packages ?? 0;
        return this.record.progress?.packed > 0
            ? this.intl.t('storefront.pallet.the-order-is-packedcount-in-packages', { count })
            : this.intl.t('storefront.pallet.picking-has-started-choose');
    }

    get writes() {
        const { record, f } = this;
        const { writes, sales_order: sales, totals } = record;
        const changed = record.lines.filter((line) => line.storefront !== line.pallet);
        const currency = this.order.currency;
        return [
            ...changed.map((line) => ({
                badge: this.intl.t('storefront.pallet.line'),
                tone: 'pk-neu',
                text: this.intl.t('storefront.pallet.name-from-to', { name: line.name, from: f.num(line.pallet), to: f.num(line.storefront) }),
            })),
            totals.storefront !== totals.pallet && {
                badge: this.intl.t('storefront.pallet.total'),
                tone: 'pk-neu',
                text: `${f.money(totals.pallet, currency)} → ${f.money(totals.storefront, currency)}`,
            },
            ...writes.put_backs.map((back) => ({
                badge: this.intl.t('storefront.pallet.task'),
                tone: 'pk-warn',
                text: this.intl.t('storefront.pallet.number-put-units-backplace', { number: sales.number, units: f.num(back.units), place: back.to ? ` → ${back.to.name ?? back.to}` : '' }),
            })),
            writes.released > 0 && {
                badge: this.intl.t('storefront.pallet.hold'),
                tone: 'pk-info',
                text: this.intl.t('storefront.pallet.count-released', { count: f.num(writes.released) }),
            },
            { badge: this.intl.t('storefront.pallet.storefront'), tone: 'pk-sky', text: this.intl.t('storefront.pallet.nothing-the-change-and-its-payment') },
        ].filter(Boolean);
    }

    /* ── The ways out ───────────────────────────────────────────────────── */

    get choices() {
        const { record, f } = this;
        if (!this.isOpen) {
            return [];
        }
        const { refusals = {} } = record;
        if (record.kind === 'oversold' && record.lines?.length) {
            const { refund } = record;
            return [
                ...record.others.map((place) => ({
                    id: `second:${place.uuid}`,
                    name: this.intl.t('storefront.pallet.ship-from-name', { name: place.name }),
                    note: this.intl.t('storefront.pallet.a-second-warehouse-its-part-ships'),
                    refusal: refusals.second,
                })),
                { id: 'backorder', name: this.intl.t('storefront.pallet.backorder'), note: this.intl.t('storefront.pallet.ships-when-stock-comes-in-the'), refusal: refusals.backorder },
                {
                    id: 'cancel',
                    name: refund?.is_whole ? this.intl.t('storefront.pallet.cancel-the-order-and-refund-on') : this.intl.t('storefront.pallet.cancel-the-missing-units-and-refund'),
                    note: refund?.amount
                        ? `${f.money(refund.amount, refund.currency)} ${this.words.method(this.method ?? refund.method, refund.method_label)}`
                        : this.intl.t('storefront.pallet.nothing-was-paid'),
                    refusal: refund?.refusal ?? refusals.cancel,
                    isDanger: true,
                },
            ];
        }
        if (record.kind === 'edited' && record.lines) {
            const { keep, less, left, is_canceled: isCanceled } = record;
            const isPacked = record.progress?.packed > 0;
            return [
                {
                    id: 'apply',
                    name: isCanceled
                        ? this.intl.t('storefront.pallet.apply-cancel-and-put-everything-back')
                        : less
                          ? isPacked
                              ? this.intl.t('storefront.pallet.apply-unpack-count-and-put-back', { count: f.num(less) })
                              : this.intl.t('storefront.pallet.apply-put-count-back', { count: f.num(less) })
                          : this.intl.t('storefront.pallet.apply-the-change'),
                    note: isCanceled
                        ? null
                        : record.more
                          ? this.intl.t('storefront.pallet.count-more-to-pick', { count: f.num(record.more) })
                          : isPacked
                            ? this.intl.t('storefront.pallet.repack-ship-count', { count: f.num(left) })
                            : this.intl.t('storefront.pallet.ship-count', { count: f.num(left) }),
                    refusal: record.apply_refusal ?? refusals.apply,
                },
                keep && {
                    id: 'keep',
                    name: this.intl.t('storefront.pallet.keep-pallet-ship-count', { count: f.num(record.lines.reduce((sum, line) => sum + line.pallet, 0)) }),
                    note: keep.amount
                        ? keep.direction === 'charge'
                            ? this.intl.t('storefront.pallet.storefront-is-changed-back-amount-method', {
                                  amount: f.money(keep.amount, keep.currency),
                                  method: this.words.method(this.method ?? keep.method, keep.method_label),
                              })
                            : this.intl.t('storefront.pallet.storefront-is-changed-back-amount-method', {
                                  amount: f.money(keep.amount, keep.currency),
                                  method: this.words.method(this.method ?? keep.method, keep.method_label),
                              })
                        : this.intl.t('storefront.pallet.storefront-is-changed-back'),
                    refusal: keep.refusal ?? refusals.keep,
                },
                {
                    id: 'ask',
                    name: record.asked ? this.intl.t('storefront.pallet.ask-the-customer-again') : this.intl.t('storefront.pallet.ask-the-customer'),
                    note: this.intl.t('storefront.pallet.a-message-from-the-store-the'),
                    refusal: record.can_message ? refusals.ask : this.intl.t('storefront.pallet.this-order-has-no-chat-with'),
                },
            ].filter(Boolean);
        }
        return [];
    }

    get chosen() {
        return this.choices.find((one) => one.id === this.choice && !one.refusal) ?? null;
    }

    /** The price of the way chosen, for the ones that move money. */
    get price() {
        return { cancel: this.record?.refund, keep: this.record?.keep }[this.choice] ?? null;
    }

    get method() {
        return this.settlement;
    }

    get methods() {
        const { price } = this;
        return (price?.options ?? []).length > 1
            ? price.options.map((value) => ({ value, label: this.words.method(value, price.method_label), isOn: value === (this.method ?? price.method) }))
            : [];
    }

    get label() {
        const way = this.choice?.split(':')[0];
        return (
            {
                second: this.chosen?.name,
                backorder: this.isTelling ? this.intl.t('storefront.pallet.backorder-and-tell-the-customer') : this.intl.t('storefront.pallet.backorder'),
                cancel: this.price?.amount ? this.intl.t('storefront.pallet.cancel-and-refund') : this.intl.t('storefront.pallet.cancel-2'),
                apply: this.record?.is_canceled
                    ? this.intl.t('storefront.pallet.cancel-and-put-back')
                    : this.record?.less
                      ? this.record.progress?.packed > 0
                          ? this.intl.t('storefront.pallet.apply-and-repack')
                          : this.intl.t('storefront.pallet.apply-and-put-back')
                      : this.intl.t('storefront.pallet.apply'),
                keep: this.intl.t('storefront.pallet.keep-pallet'),
                ask: this.intl.t('storefront.pallet.send-and-hold-the-order'),
            }[way] ?? this.intl.t('storefront.pallet.resolve')
        );
    }

    pick = (id) => {
        this.choice = id;
        this.settlement = null;
        this.error = null;
    };

    setMethod = (event) => {
        this.settlement = event.target.value;
    };

    /** An order without a customer has nobody to tell. */
    get isTelling() {
        return this.wantsTold && Boolean(this.record?.order?.customer);
    }

    toggleTelling = (event) => {
        this.wantsTold = event.target.checked;
    };

    type = (event) => {
        this.message = event.target.value;
        this.error = null;
    };

    confirm(way, price) {
        const amount = this.f.money(price.amount, price.currency);
        const method = this.words.method(this.method ?? price.method, price.method_label);
        const order = this.order.id;
        const isCharge = price.direction === 'charge';
        return this.flow.confirm({
            title: price.amount
                ? isCharge
                    ? this.intl.t('storefront.pallet.ask-the-customer-for-amount', { amount })
                    : this.intl.t('storefront.pallet.give-amount-back-to-the-customer', { amount })
                : this.intl.t('storefront.pallet.change-the-storefront-order'),
            body: [
                way === 'cancel'
                    ? price.is_whole
                        ? this.intl.t('storefront.pallet.storefront-order-order-is-canceled', { order })
                        : this.intl.t('storefront.pallet.the-missing-units-come-off-storefront', { order })
                    : this.intl.t('storefront.pallet.storefront-order-order-goes-back-to', { order }),
                price.amount
                    ? isCharge
                        ? this.intl.t('storefront.pallet.amount-is-asked-method', { amount, method })
                        : this.intl.t('storefront.pallet.amount-goes-method-this-cannot-be', { amount, method })
                    : this.intl.t('storefront.pallet.no-money-moves'),
            ].join(' '),
            accept: price.amount
                ? isCharge
                    ? this.intl.t('storefront.pallet.ask-for-amount', { amount })
                    : this.intl.t('storefront.pallet.give-amount-back', { amount })
                : this.intl.t('storefront.pallet.change-it'),
            danger: way === 'cancel',
        });
    }

    save = async () => {
        const { chosen, price } = this;
        if (!chosen || this.busy) {
            return;
        }
        const [way, warehouse] = chosen.id.split(':');
        if (price && !(await this.confirm(way, price))) {
            return;
        }
        const data = {
            how: way,
            ...(warehouse ? { warehouse_uuid: warehouse } : {}),
            ...(price ? { confirm_amount: price.amount, settlement: this.method ?? price.method } : {}),
            ...(way === 'backorder' ? { tell: this.isTelling, message: this.message.trim() } : {}),
            ...(way === 'ask' ? { message: this.message.trim() } : {}),
        };
        const done = await this.act('save', () => this.stores.post(`sync/conflicts/${this.record.uuid}/resolve`, data));
        if (done) {
            this.finish(way === 'ask' ? this.intl.t('storefront.pallet.asked-the-order-is-on-hold') : this.intl.t('storefront.pallet.conflict-resolved'), done);
        } else if (!this.isDestroying) {
            // an amount or the stock may have changed meanwhile
            const said = this.error;
            await this.load();
            this.error = said;
        }
    };

    finish(text, done) {
        this.flow.toast(text);
        this.message = '';
        this.api.changed('storefront-sync', 'sales-orders', 'reservations', 'stock');
        this.args.close(done);
    }

    /* ── Product not linked ─────────────────────────────────────────────── */

    missingName = (row) => [row.name, row.sku].filter(Boolean).join(' · ');
    productName = (product) => product.name;
    productMeta = (product) => product.sku;

    /** Links the Pallet product somebody picked to the Storefront one the order asks for. */
    link = (row, product) => product && openLink(this, [product], { store: row.store, query: row.name });

    openProduct = (row) => {
        this.flow.closeAll();
        this.openRoute('catalog.products.index.details', row.pallet, { queryParams: { tab: 'storefront' } });
    };

    retry = async () => {
        const done = await this.act('save', () => this.stores.post(`sync/conflicts/${this.record.uuid}/resolve`, { how: 'retry' }));
        if (done) {
            this.finish(this.intl.t('storefront.pallet.the-sales-order-was-created'), done);
        } else if (!this.isDestroying) {
            const said = this.error;
            await this.load();
            this.error = this.isOpen ? said : null;
        }
    };

    /* ── Opening ────────────────────────────────────────────────────────── */

    openSales = () => {
        this.flow.closeAll();
        this.openRoute('orders.sales-orders.details', this.record.sales_order.id);
    };

    get ending() {
        return this.words.ending(this.record.resolution);
    }
}
