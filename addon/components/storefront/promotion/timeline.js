import Component from '@glimmer/component';
import { tracked } from '@glimmer/tracking';
import { inject as service } from '@ember/service';
import { action } from '@ember/object';
import { htmlSafe } from '@ember/template';
import { task } from 'ember-concurrency';
import { addDays, addWeeks, differenceInCalendarDays, format, isValid, startOfDay, startOfMonth, startOfWeek, addMonths } from 'date-fns';
import getCurrency from '@fleetbase/ember-ui/utils/get-currency';
import promotionLifecycle from '@fleetbase/storefront-engine/utils/promotion-lifecycle';

const DAY = 24 * 60 * 60 * 1000;

/** The calendar's spans: how many weeks it shows and how far back from today it starts. */
const RANGES = {
    '6w': { weeks: 6, back: 2 },
    quarter: { weeks: 13, back: 4 },
    year: { weeks: 52, back: 8 },
};

/** A bar's tone for a promotion's lifecycle. */
const TONES = { active: 'ok', scheduled: 'info', paused: 'warn', ended: 'muted', draft: 'draft' };

/** An amount in the currency's minor units, short: `₮1.24M`, `$970K`. */
export function compactMoney(amount, currencyCode) {
    const currency = getCurrency(currencyCode) ?? { symbol: `${currencyCode ?? ''} `, decimalSeparator: '.' };
    const major = Number(amount ?? 0) / (currency.decimalSeparator ? 100 : 1);
    const number = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 }).format(major);

    return `${currency.symbol ?? ''}${number}`;
}

function toDate(value) {
    if (!value) {
        return null;
    }
    const date = value instanceof Date ? value : new Date(value);

    return isValid(date) ? date : null;
}

/**
 * `Storefront::Promotion::Timeline` — the promotions hub's calendar view (Promotions B's planner as an
 * alternate view of A): each promotion a bar across the weeks it runs, in its lifecycle's tone, with its
 * redemptions and discount given so far; the campaign sends as markers on their own row; a line for today.
 * Clicking a bar opens its card (open it, manage codes, announce). Under the calendar, what needs attention:
 * sends due soon, paused promotions and drafts with no schedule.
 *
 * `@promotions`, `@ownerId` (whose campaigns to show), `@onOpen(promotion)`, `@onManageCodes(promotion)`,
 * `@onAnnounce(promotion)`, `@onSetStatus(promotion, status)`, `@onOpenCampaigns()`.
 */
export default class StorefrontPromotionTimelineComponent extends Component {
    @service store;
    @service intl;

    @tracked range = '6w';
    /** Weeks the window is moved from its default (negative is earlier). */
    @tracked shift = 0;
    @tracked selectedId = null;
    @tracked campaigns = [];

    constructor() {
        super(...arguments);
        this.loadCampaigns.perform();
    }

    @task *loadCampaigns() {
        if (!this.args.ownerId) {
            return;
        }
        try {
            const campaigns = yield this.store.query('campaign', { owner: this.args.ownerId, limit: 100, sort: '-created_at' });
            this.campaigns = campaigns?.toArray?.() ?? Array.from(campaigns ?? []);
        } catch {
            this.campaigns = [];
        }
    }

    get ranges() {
        return [
            { id: '6w', label: this.intl.t('storefront.promotions.timeline.six-weeks') },
            { id: 'quarter', label: this.intl.t('storefront.promotions.timeline.quarter') },
            { id: 'year', label: this.intl.t('storefront.promotions.timeline.year') },
        ].map((range) => ({ ...range, isActive: range.id === this.range }));
    }

    get spec() {
        return RANGES[this.range] ?? RANGES['6w'];
    }

    get today() {
        return startOfDay(new Date());
    }

    get start() {
        const base = startOfWeek(this.today, { weekStartsOn: 1 });

        return addWeeks(base, this.shift - this.spec.back);
    }

    get end() {
        return addWeeks(this.start, this.spec.weeks);
    }

    get totalDays() {
        return differenceInCalendarDays(this.end, this.start);
    }

    get periodLabel() {
        return `${format(this.start, 'd MMM')} – ${format(addDays(this.end, -1), 'd MMM yyyy')}`;
    }

    /** Where a date sits across the window, 0–100. */
    percentOf(date) {
        return Math.min(100, Math.max(0, ((date.getTime() - this.start.getTime()) / DAY / this.totalDays) * 100));
    }

    /** Column labels: each week's Monday, or each month's first for the year. */
    get ticks() {
        const ticks = [];

        if (this.range === 'year') {
            for (let date = startOfMonth(addMonths(this.start, 1)); date < this.end; date = addMonths(date, 1)) {
                ticks.push(this.tick(date, 'MMM'));
            }
            return ticks;
        }

        const every = this.range === 'quarter' ? 2 : 1;
        for (let week = 0; week < this.spec.weeks; week += every) {
            const date = addWeeks(this.start, week);
            ticks.push(this.tick(date, 'd MMM'));
        }
        return ticks;
    }

    /** A tick at `date`; its label gives way where the TODAY marker would cover it. */
    tick(date, pattern) {
        const left = this.percentOf(date);
        const today = this.showsToday ? this.percentOf(new Date()) : null;
        const isCovered = today !== null && today > left - 3 && today < left + 9;

        return { label: format(date, pattern), isCovered, style: htmlSafe(`left: ${left}%`) };
    }

    get todayStyle() {
        return htmlSafe(`left: ${this.percentOf(new Date())}%`);
    }

    get showsToday() {
        const now = new Date();

        return now >= this.start && now < this.end;
    }

    /** The promotions whose run meets the window, as rows with their bar. */
    get rows() {
        const promotions = this.args.promotions ?? [];
        const list = promotions?.toArray?.() ?? Array.from(promotions);

        return list
            .map((promotion) => {
                const status = promotionLifecycle(promotion);
                const startsAt = toDate(promotion.starts_at);
                const endsAt = toDate(promotion.ends_at);
                const from = startsAt ?? toDate(promotion.created_at) ?? this.start;
                const until = endsAt ?? this.end;

                if (until < this.start || from >= this.end) {
                    return null;
                }

                const left = this.percentOf(from < this.start ? this.start : from);
                const right = this.percentOf(until > this.end ? this.end : until);

                return {
                    id: promotion.id ?? promotion.public_id,
                    promotion,
                    status,
                    tone: TONES[status] ?? 'muted',
                    label: this.barLabel(promotion, status, startsAt),
                    openStart: !startsAt || startsAt < this.start,
                    openEnd: !endsAt || endsAt > this.end,
                    style: htmlSafe(`left: ${left}%; width: ${Math.max(right - left, 1.5)}%`),
                    isSelected: (promotion.id ?? promotion.public_id) === this.selectedId,
                    popoverStyle: htmlSafe(`left: min(${left}%, calc(100% - 300px))`),
                };
            })
            .filter(Boolean)
            .sort((a, b) => (toDate(a.promotion.starts_at)?.getTime() ?? 0) - (toDate(b.promotion.starts_at)?.getTime() ?? 0));
    }

    barLabel(promotion, status, startsAt) {
        const redemptions = Number(promotion.stats?.redemptions ?? 0);
        const given = Number(promotion.stats?.discount_given ?? 0);

        if (status === 'scheduled' && startsAt) {
            return promotion.trigger === 'code'
                ? this.intl.t('storefront.promotions.timeline.code-starts', { date: format(startsAt, 'd MMM') })
                : this.intl.t('storefront.promotions.timeline.starts', { date: format(startsAt, 'd MMM') });
        }
        if (status === 'paused') {
            return this.intl.t('storefront.promotions.statuses.paused');
        }
        if (status === 'draft') {
            return this.intl.t('storefront.promotions.statuses.draft');
        }
        if (!promotion.starts_at && !promotion.ends_at) {
            return this.intl.t('storefront.promotions.timeline.always', { count: redemptions });
        }

        if (redemptions === 0) {
            return status === 'ended' ? this.intl.t('storefront.promotions.statuses.ended') : '';
        }

        return given > 0 ? `${redemptions} · ${compactMoney(given, promotion.currency ?? this.args.currency)}` : String(redemptions);
    }

    /** Campaign sends in the window: sent, or scheduled to send. */
    get sends() {
        return this.campaigns
            .map((campaign) => {
                const at = toDate(campaign.sent_at) ?? toDate(campaign.send_at);
                if (!at || at < this.start || at >= this.end) {
                    return null;
                }

                return { id: campaign.id, name: campaign.name, isSent: Boolean(campaign.sent_at), style: htmlSafe(`left: ${this.percentOf(at)}%`), when: format(at, 'd MMM, HH:mm') };
            })
            .filter(Boolean);
    }

    get selected() {
        return this.rows.find((row) => row.isSelected) ?? null;
    }

    get selectedFacts() {
        const row = this.selected;
        if (!row) {
            return null;
        }
        const promotion = row.promotion;
        const endsAt = toDate(promotion.ends_at);
        const daysLeft = endsAt ? differenceInCalendarDays(endsAt, this.today) : null;

        return {
            redemptions: Number(promotion.stats?.redemptions ?? 0),
            given: promotion.stats?.discount_given ?? 0,
            currency: promotion.currency ?? this.args.currency,
            endsIn: daysLeft !== null && daysLeft >= 0 && row.status === 'active' ? this.intl.t('storefront.promotions.timeline.ends-in', { count: daysLeft }) : null,
            runs: [toDate(promotion.starts_at), endsAt].map((date) => (date ? format(date, 'd MMM') : null)),
        };
    }

    /** What needs a look: sends due within a week, paused promotions, drafts with no schedule. */
    get attention() {
        const items = [];
        const soon = addDays(new Date(), 7);

        for (const campaign of this.campaigns) {
            const at = toDate(campaign.send_at);
            if (!campaign.sent_at && at && at > new Date() && at < soon) {
                items.push({
                    id: `campaign-${campaign.id}`,
                    kind: 'campaign',
                    tone: 'info',
                    status: this.intl.t('storefront.promotions.statuses.scheduled'),
                    title: this.intl.t('storefront.promotions.timeline.send-due', { name: campaign.name, count: differenceInCalendarDays(at, this.today) }),
                    meta: [campaign.segment_name, campaign.promotion_name].filter(Boolean).join(' · '),
                    campaign,
                });
            }
        }

        const list = (this.args.promotions?.toArray?.() ?? Array.from(this.args.promotions ?? [])).filter(Boolean);
        for (const promotion of list) {
            const status = promotionLifecycle(promotion);
            if (status === 'paused') {
                items.push({
                    id: `promotion-${promotion.id}`,
                    kind: 'paused',
                    tone: 'warn',
                    status: this.intl.t('storefront.promotions.statuses.paused'),
                    title: this.intl.t('storefront.promotions.timeline.is-paused', { name: promotion.name }),
                    meta: this.intl.t('storefront.promotions.timeline.paused-meta', { count: Number(promotion.stats?.redemptions ?? 0) }),
                    promotion,
                });
            } else if (status === 'draft' && !promotion.starts_at) {
                items.push({
                    id: `promotion-${promotion.id}`,
                    kind: 'draft',
                    tone: 'muted',
                    status: this.intl.t('storefront.promotions.statuses.draft'),
                    title: this.intl.t('storefront.promotions.timeline.no-schedule', { name: promotion.name }),
                    meta: this.intl.t('storefront.promotions.timeline.draft-meta'),
                    promotion,
                });
            }
        }

        return items.slice(0, 6);
    }

    @action setRange(id) {
        this.range = id;
        this.shift = 0;
    }

    @action move(direction) {
        this.shift += direction * (this.range === 'year' ? 12 : this.range === 'quarter' ? 4 : 2);
    }

    @action goToday() {
        this.shift = 0;
    }

    @action select(row) {
        this.selectedId = this.selectedId === row.id ? null : row.id;
    }

    @action closeSelected() {
        this.selectedId = null;
    }
}
