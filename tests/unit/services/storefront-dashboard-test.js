import { module, test } from 'qunit';
import { setupTest } from 'dummy/tests/helpers';
import { settled } from '@ember/test-helpers';
import Service from '@ember/service';
import { format, subDays } from 'date-fns';

module('Unit | Service | storefront-dashboard', function (hooks) {
    setupTest(hooks);

    test('it defaults to the last 30 days', function (assert) {
        const service = this.owner.lookup('service:storefront-dashboard');

        assert.strictEqual(service.label, 'Last 30 Days');
        assert.ok(service.start, 'start date is set');
        assert.ok(service.end, 'end date is set');
        assert.deepEqual(service.queryParams, { start: service.start, end: service.end });
        assert.deepEqual(service.withStore('store_1'), { store: 'store_1', start: service.start, end: service.end });
    });

    test('it updates from date picker selections', function (assert) {
        assert.expect(5);

        const service = this.owner.lookup('service:storefront-dashboard');
        const done = assert.async();

        service.on('periodChanged', (queryParams) => {
            assert.deepEqual(queryParams, { start: '2026-05-01', end: '2026-05-31' });
            assert.strictEqual(service.version, 1);
            done();
        });

        service.selectDates({ formattedDate: ['2026-05-01', '2026-05-31'] });

        assert.strictEqual(service.label, 'Custom');
        assert.strictEqual(service.start, '2026-05-01');
        assert.strictEqual(service.end, '2026-05-31');
    });

    test('it updates from quick-select ranges', function (assert) {
        const service = this.owner.lookup('service:storefront-dashboard');

        service.selectRange({
            label: 'Last 7 Days',
            getValue() {
                return [new Date(2026, 4, 25), new Date(2026, 4, 31)];
            },
        });

        assert.strictEqual(service.label, 'Last 7 Days');
        assert.strictEqual(service.start, '2026-05-25');
        assert.strictEqual(service.end, '2026-05-31');
        assert.strictEqual(service.formattedRange, 'May 25, 2026 - May 31, 2026');
    });

    test('date picker presets select silently and emit one labeled period change', function (assert) {
        const service = this.owner.lookup('service:storefront-dashboard');
        const button = service.datePickerButtons.find((candidate) => candidate.content === 'Last 7 Days');
        const calls = [];
        let changes = 0;
        const datepicker = {
            selectDate(dates, options) {
                calls.push({ dates, options });
            },
            hide() {
                calls.push({ hidden: true });
            },
        };

        service.on('periodChanged', () => changes++);
        button.onClick(datepicker);

        assert.strictEqual(service.label, 'Last 7 Days');
        assert.strictEqual(changes, 1, 'refreshes dashboard widgets once');
        assert.strictEqual(calls[0].dates.length, 2, 'selects a complete range');
        assert.deepEqual(calls[0].options, { silent: true }, 'suppresses the delayed AirDatepicker onSelect callback');
        assert.deepEqual(calls[1], { hidden: true }, 'closes the picker after applying the range');
    });

    module('loadOverview', function (hooks) {
        hooks.beforeEach(function () {
            const calls = (this.calls = []);
            this.owner.register(
                'service:fetch',
                class {
                    static create(props = {}) {
                        return Object.assign(new this(), props);
                    }

                    get(path, query, options) {
                        calls.push({ path, query, options });
                        if (query.store === 'broken') {
                            throw new Error('Overview unavailable');
                        }
                        return { metrics: { revenue: { value: calls.length } } };
                    }
                }
            );
            this.service = this.owner.lookup('service:storefront-dashboard');
        });

        test('tiles loading in the same run loop share one request', async function (assert) {
            const first = this.service.loadOverview('store_1');
            const second = this.service.loadOverview('store_1');

            assert.strictEqual(first, second);
            assert.deepEqual(await second, { metrics: { revenue: { value: 1 } } });
            assert.deepEqual(this.calls, [
                { path: 'analytics/overview', query: this.service.withStore('store_1'), options: { namespace: 'storefront/int/v1' } },
            ]);
        });

        test('another store or period is its own request', function (assert) {
            this.service.loadOverview('store_1');
            this.service.loadOverview('store_2');
            this.service.setRange('2026-05-01', '2026-05-31', 'Custom', { silent: true });
            this.service.loadOverview('store_1');

            assert.strictEqual(this.calls.length, 3);
        });

        test('a load in a later run loop asks again', async function (assert) {
            const first = this.service.loadOverview('store_1');
            await settled();

            assert.notStrictEqual(this.service.loadOverview('store_1'), first);
            assert.strictEqual(this.calls.length, 2);
        });

        test('a request that throws rejects every tile that shares it', async function (assert) {
            await assert.rejects(this.service.loadOverview('broken'), /Overview unavailable/);
        });
    });

    module('the dashboard toggle', function (hooks) {
        hooks.beforeEach(function () {
            const test = this;
            this.shownPeriod = null;
            this.owner.register(
                'service:dashboard',
                class extends Service {
                    get shownPeriod() {
                        return test.shownPeriod;
                    }
                    followPeriod(callback) {
                        test.toggle = callback;
                    }
                }
            );
        });

        test('the widgets follow its period, once per change', function (assert) {
            const service = this.owner.lookup('service:storefront-dashboard');
            const today = format(new Date(), 'yyyy-MM-dd');
            let reloads = 0;
            service.on('periodChanged', () => reloads++);

            this.toggle('month');
            assert.strictEqual(reloads, 0, 'it is on the last 30 days already');

            this.toggle('week');
            assert.strictEqual(service.label, 'Last 7 Days');
            assert.deepEqual(service.queryParams, { start: format(subDays(new Date(), 6), 'yyyy-MM-dd'), end: today });

            this.toggle('year');
            assert.strictEqual(reloads, 1, 'an unknown period is ignored');
        });

        test('it starts on the period the toggle shows', function (assert) {
            this.shownPeriod = 'today';
            const service = this.owner.lookup('service:storefront-dashboard');
            const today = format(new Date(), 'yyyy-MM-dd');

            assert.strictEqual(service.label, 'Today');
            assert.deepEqual(service.queryParams, { start: today, end: today });
        });
    });
});
