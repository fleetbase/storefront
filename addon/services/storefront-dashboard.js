import Service, { inject as service } from '@ember/service';
import Evented from '@ember/object/evented';
import { action } from '@ember/object';
import { tracked } from '@glimmer/tracking';
import { next } from '@ember/runloop';
import { format, parseISO, subDays } from 'date-fns';
import { createDateRangeButtons, formatDateRange, getDateRangeByLabel } from '../utils/commerce-date-ranges';

const DEFAULT_RANGE_LABEL = 'Last 30 Days';
const QUERY_DATE_FORMAT = 'yyyy-MM-dd';

/** The dashboard toggle's periods: their label, and their days up to and including today. */
const PERIODS = {
    today: { label: 'Today', days: 1 },
    week: { label: 'Last 7 Days', days: 7 },
    month: { label: 'Last 30 Days', days: 30 },
};

export default class StorefrontDashboardService extends Service.extend(Evented) {
    @service fetch;
    @service dashboard;

    @tracked start;
    @tracked end;
    @tracked label = DEFAULT_RANGE_LABEL;
    @tracked formattedRange;
    @tracked version = 0;
    @tracked datePickerValue = '';
    @tracked datePickerButtons = [];

    /** `analytics/overview` requests started in the current run loop, by their query. */
    overviewRequests = new Map();

    constructor() {
        super(...arguments);
        // Where the dashboard has its period toggle, its widgets report on that period.
        // Elsewhere the date picker sets the range, from a default of the last 30 days.
        const shownPeriod = this.dashboard.shownPeriod;
        if (PERIODS[shownPeriod]) {
            this.followDashboardPeriod(shownPeriod, { silent: true });
        } else {
            const [startDate, endDate] = getDateRangeByLabel(DEFAULT_RANGE_LABEL);
            this.setRange(startDate, endDate, DEFAULT_RANGE_LABEL, { silent: true });
        }
        this.datePickerButtons = this.createDatePickerButtons();

        this.dashboard.followPeriod?.((period) => this.followDashboardPeriod(period));
    }

    /** Reports on the dashboard's period; `setRange` skips the range it already has. */
    followDashboardPeriod(period, options = {}) {
        const { label, days } = PERIODS[period] ?? {};

        if (days) {
            const today = new Date();
            this.setRange(subDays(today, days - 1), today, label, options);
        }
    }

    get queryParams() {
        return {
            start: this.start,
            end: this.end,
        };
    }

    createDatePickerButtons() {
        return createDateRangeButtons((range) => {
            this.setRange(range.startDate, range.endDate, range.label);
        });
    }

    withStore(store) {
        return {
            store,
            ...this.queryParams,
        };
    }

    /**
     * The store's overview for the current period. Every KPI tile reads its metric from
     * this one response, so the tiles that load together (the dashboard's first render, a
     * period change, an order event) share a single request. The request is shared only
     * within the run loop it started in: a load after that asks again, so a tile never
     * reads figures from before the event that made it reload.
     *
     * @param {String} store The store's public id.
     * @return {Promise<Object>}
     */
    loadOverview(store) {
        const params = this.withStore(store);
        const key = JSON.stringify(params);

        if (!this.overviewRequests.has(key)) {
            // A stub or adapter may answer or throw synchronously; the promise covers both.
            const request = new Promise((resolve) => resolve(this.fetch.get('analytics/overview', params, { namespace: 'storefront/int/v1' })));
            this.overviewRequests.set(key, request);

            next(() => {
                if (this.overviewRequests.get(key) === request) {
                    this.overviewRequests.delete(key);
                }
            });
        }

        return this.overviewRequests.get(key);
    }

    @action selectDates({ date, formattedDate }) {
        if (!formattedDate) {
            return;
        }

        const [start, end] = Array.isArray(formattedDate) ? formattedDate : [formattedDate, formattedDate];

        if (start && end) {
            this.setRange(start, end, 'Custom');
        } else if (Array.isArray(date) && date.length === 2) {
            this.setRange(date[0], date[1], 'Custom');
        }
    }

    @action selectRange(range) {
        if (!range) {
            return;
        }

        if (typeof range.getValue === 'function') {
            const [startDate, endDate] = range.getValue();
            this.setRange(startDate, endDate, range.label);
            return;
        }

        this.setRange(range.startDate ?? range.start, range.endDate ?? range.end, range.label);
    }

    setRange(start, end, label = 'Custom', options = {}) {
        const startDate = this.normalizeDate(start);
        const endDate = this.normalizeDate(end);

        if (!startDate || !endDate) {
            return;
        }

        const nextStart = format(startDate, QUERY_DATE_FORMAT);
        const nextEnd = format(endDate, QUERY_DATE_FORMAT);

        if (this.start === nextStart && this.end === nextEnd && this.label === label) {
            return;
        }

        this.start = nextStart;
        this.end = nextEnd;
        this.datePickerValue = `${nextStart},${nextEnd}`;
        this.label = label;
        this.formattedRange = formatDateRange(startDate, endDate);

        if (!options.silent) {
            this.version++;
            this.trigger('periodChanged', this.queryParams);
        }
    }

    normalizeDate(value) {
        if (!value) {
            return null;
        }

        if (value instanceof Date) {
            return value;
        }

        if (typeof value === 'string') {
            return parseISO(value);
        }

        return null;
    }
}
