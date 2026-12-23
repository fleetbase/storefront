import PalletScreen, { screen, tracked } from '../../utils/pallet-screen';
import SyncWords, { openConflict } from '../../utils/pallet-sync-words';

/** Stores without a mapping that show before somebody asks for the rest. */
const UNMAPPED_SHOWN = 3;

/** Orders of stores in Pallet: which store ships from where and by what rules, what the sync did, and the conflicts. */
export default class ProductPalletSyncComponent extends PalletScreen {
    @tracked tab = 'stores';
    @tracked home = null;
    @tracked picked = null;
    @tracked isWhole = false;
    @tracked log = null;
    @tracked result = '';
    @tracked store = '';
    @tracked conflicts = null;
    @tracked status = 'open';
    @tracked query = '';
    words = new SyncWords(this.intl, this.f);
    rulesComponent = screen('pallet-store-rules');
    #timer = null;

    constructor() {
        super(...arguments);
        this.load();
        this.listen(['storefront-sync', 'sales-orders', 'products'], this.load);
    }

    load = () => {
        this.loadError = null;
        return Promise.all([this.read('home', () => this.stores.get('sync/stores')), this.tab === 'conflicts' && this.loadConflicts(), this.tab === 'log' && this.loadLog()]);
    };

    loadLog = () => this.read('log', () => this.stores.get('sync/log', { result: this.result, store: this.store, query: this.query.trim() }));

    loadConflicts = () => this.read('conflicts', () => this.stores.get('sync/conflicts', { status: this.status, query: this.query.trim() }));

    get tabs() {
        return [
            { id: 'stores', label: this.intl.t('storefront.pallet.stores') },
            { id: 'log', label: this.intl.t('storefront.pallet.sync-log') },
            { id: 'conflicts', label: this.intl.t('storefront.pallet.conflicts'), count: (this.conflicts?.open ?? this.home?.conflicts) || null },
        ];
    }

    goTab = (tab) => {
        this.tab = tab;
        this.query = '';
        this.loadError = null;
        return tab === 'log' ? this.loadLog() : tab === 'conflicts' ? this.loadConflicts() : this.load();
    };

    type = (event) => {
        this.query = event.target.value;
        clearTimeout(this.#timer);
        this.#timer = setTimeout(() => !this.isDestroying && (this.tab === 'log' ? this.loadLog() : this.loadConflicts()), 250);
    };

    /* ── Stores ─────────────────────────────────────────────────────────── */

    get rows() {
        const { f } = this;
        const all = this.home?.stores ?? [];
        const shown = this.isWhole ? all : all.filter((row) => row.uuid || all.filter((one) => !one.uuid).indexOf(row) < UNMAPPED_SHOWN);
        return shown.map((row) => {
            const { rules } = row;
            return {
                row,
                key: row.uuid ?? row.store.uuid,
                name: row.store?.name ?? this.intl.t('storefront.pallet.every-store'),
                network: row.network?.name,
                isPicked: Boolean(row.uuid) && row.uuid === this.current?.uuid,
                when: rules && (rules.create_on === 'placed' ? this.intl.t('storefront.pallet.placed') : this.intl.t('storefront.pallet.paid')),
                hold: rules && (rules.reserve ? this.intl.t('storefront.pallet.count-min', { count: rules.hold_minutes }) : this.intl.t('storefront.pallet.off-2')),
                back: rules && (rules.status_back ? this.intl.t('storefront.pallet.shipped-delivered') : this.intl.t('storefront.pallet.off-2')),
                last: row.last && { id: row.last.id, ago: f.ago(row.last.at) },
                health: !row.is_active
                    ? { text: this.intl.t('storefront.pallet.off-2'), tone: 'pk-neu' }
                    : row.conflicts
                      ? { text: this.intl.t('storefront.pallet.count-conflicts', { count: row.conflicts }), tone: 'pk-warn' }
                      : row.failed
                        ? { text: this.intl.t('storefront.pallet.count-failed', { count: row.failed }), tone: 'pk-crit' }
                        : { text: this.intl.t('storefront.pallet.in-sync'), tone: 'pk-ok' },
            };
        });
    }

    get hiddenCount() {
        return (this.home?.stores.length ?? 0) - this.rows.length;
    }

    showAll = () => {
        this.isWhole = true;
    };

    /** The mapped store whose rules are shown. */
    get current() {
        const mapped = (this.home?.stores ?? []).filter((row) => row.uuid);
        return mapped.find((row) => row.uuid === this.picked) ?? mapped[0] ?? null;
    }

    get currentName() {
        const { store, network } = this.current;
        return [store?.name ?? this.intl.t('storefront.pallet.every-store'), network?.name].filter(Boolean).join(' · ');
    }

    get isRefused() {
        return Boolean(this.home?.refusal);
    }

    pick = (row) => {
        if (row.uuid) {
            this.picked = row.uuid;
        } else if (!this.isRefused) {
            this.map(row);
        }
    };

    map = (row) =>
        this.flow.sheet(
            screen('pallet-store-map'),
            { row: row?.store ? row : null },
            {
                width: 720,
                label: this.intl.t('storefront.pallet.map-a-store'),
                onClose: (done) => {
                    if (done?.uuid) {
                        this.picked = done.uuid;
                    }
                },
            }
        );

    mapNew = () => this.map(null);

    save = async (data) => {
        const { uuid } = this.current;
        const isSaved = await this.act('save', () => this.stores.put(`sync/stores/${uuid}`, data));
        await this.load();
        return isSaved;
    };

    setRule = (key, value) => this.save({ rules: { [key]: value } });

    toggleActive = async () => {
        const { is_active: isActive } = this.current;
        const isSure =
            !isActive ||
            (await this.flow.confirm({
                title: this.intl.t('storefront.pallet.turn-off-the-sync-for-name', { name: this.currentName }),
                body: this.intl.t('storefront.pallet.new-orders-stay-in-storefront-orders'),
                accept: this.intl.t('storefront.pallet.turn-off'),
            }));
        if (isSure && (await this.save({ is_active: !isActive })) && !isActive) {
            this.flow.toast(this.intl.t('storefront.pallet.orders-placed-from-now-on-come'));
        }
    };

    unmap = async () => {
        const { uuid } = this.current;
        const isSure = await this.flow.confirm({
            title: this.intl.t('storefront.pallet.remove-the-mapping-of-name', { name: this.currentName }),
            body: this.intl.t('storefront.pallet.its-rules-are-gone-and-new'),
            accept: this.intl.t('storefront.pallet.remove-the-mapping'),
            danger: true,
        });
        if (isSure && (await this.act('save', () => this.stores.delete(`sync/stores/${uuid}`)))) {
            this.picked = null;
            this.load();
        }
    };

    changeWarehouse = () => this.map(this.current);

    /* ── Log ────────────────────────────────────────────────────────────── */

    entry = (entry) => ({
        ...entry,
        when: this.f.when(entry.at),
        order: entry.order.uuid ? entry.order.id : null,
        what: this.words.event(entry),
        said: entry.result === 'created' && entry.sales_order ? null : this.words.result(entry),
    });

    get latest() {
        return (this.home?.log ?? []).map(this.entry);
    }

    get entries() {
        return (this.log?.log ?? []).map(this.entry);
    }

    get results() {
        return [
            ['', this.intl.t('storefront.pallet.everything')],
            ['problems', this.intl.t('storefront.pallet.conflicts-and-failures')],
            ['checkout', this.intl.t('storefront.pallet.checkouts')],
            ['paid', this.intl.t('storefront.pallet.paid')],
            ['edited', this.intl.t('storefront.pallet.edits')],
            ['canceled', this.intl.t('storefront.pallet.canceled')],
            ['shipped', this.intl.t('storefront.pallet.shipped')],
            ['delivered', this.intl.t('storefront.pallet.delivered')],
        ].map(([value, label]) => ({ value, label }));
    }

    get mapped() {
        return this.rows.filter(({ row }) => row.uuid).map(({ row, name, network }) => ({ uuid: row.uuid, name: [name, network].filter(Boolean).join(' · ') }));
    }

    setResult = (event) => {
        this.result = event.target.value;
        this.loadLog();
    };

    setStore = (event) => {
        this.store = event.target.value;
        this.loadLog();
    };

    more = async () => {
        const before = this.log.log;
        const next = await this.act('more', () => this.stores.get('sync/log', { result: this.result, store: this.store, query: this.query.trim(), before: before[before.length - 1].id }));
        if (next && !this.isDestroying) {
            this.log = { ...next, log: [...before, ...next.log] };
        }
    };

    openResult = (entry) => (entry.data?.conflict ? openConflict(this, entry.data.conflict) : null);

    openSales = (sales) => this.openRoute('orders.sales-orders.details', sales.id);

    retry = async (entry) => {
        const done = await this.act('retry', () => this.stores.post(`sync/orders/${entry.order.uuid}`));
        if (done) {
            this.flow.toast(done.state === 'failed' ? { text: this.intl.t('storefront.pallet.it-failed-again'), tone: 'crit' } : this.intl.t('storefront.pallet.synced'));
            this.api.changed('sales-orders');
        }
    };

    /* ── Conflicts ──────────────────────────────────────────────────────── */

    get conflictRows() {
        return (this.conflicts?.rows ?? []).map((row) => ({
            ...row,
            badge: this.words.kind(row),
            since: this.f.ago(row.since),
            ended: this.words.ending(row.resolution),
            resolved: this.f.when(row.resolved_at),
        }));
    }

    setStatus = (status) => {
        this.status = status;
        this.loadConflicts();
    };

    open = (row) => openConflict(this, row.uuid);
}
