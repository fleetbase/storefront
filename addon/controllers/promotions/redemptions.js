import BaseController from '@fleetbase/storefront-engine/controllers/base-controller';
import { tracked, cached } from '@glimmer/tracking';
import { inject as service } from '@ember/service';
import { action } from '@ember/object';
import { isBlank } from '@ember/utils';
import { task, timeout } from 'ember-concurrency';

/**
 * Every time a promotion was used: the data the API already records, with no screen until now.
 */
export default class PromotionsRedemptionsController extends BaseController {
    @service intl;
    @service storefrontOrderActions;
    @service store;
    queryParams = this.registeredQueryParams('promotion-redemption', ['query', 'promotion', 'status', 'page']);
    @tracked query;
    @tracked promotion;
    @tracked status;
    @tracked page = 1;

    /** The status pills over the table; each filters the list on the server. */
    statusTabs = ['all', 'redeemed', 'reserved', 'released'];

    get tabs() {
        const active = this.status ?? 'all';

        return this.statusTabs.map((id) => ({ id, label: this.intl.t(`storefront.promotions.statuses.${id}`), isActive: id === active }));
    }

    get hasFilters() {
        return Boolean(this.query || this.promotion || this.status || this.page > 1);
    }

    @action selectStatusTab(tab) {
        this.status = tab.id === 'all' ? null : tab.id;
        this.page = 1;
    }

    get columns() {
        return [
            {
                id: 'promotion',
                label: this.intl.t('storefront.promotions.list.tab-title'),
                valuePath: 'promotion_name',
                cellComponent: 'storefront/promotion/title-cell',
                resizable: true,
                width: '220px',
            },
            { id: 'code', label: this.intl.t('storefront.promotions.codes.code'), valuePath: 'code', cellComponent: 'click-to-copy', width: '140px' },
            { id: 'customer', label: this.intl.t('storefront.common.customer'), valuePath: 'customer_name', cellComponent: 'storefront/promotion/text-cell', width: '180px' },
            { id: 'order', label: this.intl.t('storefront.common.orders'), valuePath: 'order_public_id', cellComponent: 'table/cell/anchor', action: this.viewOrder, width: '170px' },
            {
                id: 'amount',
                label: this.intl.t('storefront.promotions.redemptions.discount'),
                valuePath: 'amount',
                currencyPath: 'currency',
                cellComponent: 'storefront/promotion/money-cell',
                cellClassNames: 'storefront-promo-table__number',
                width: '120px',
            },
            { id: 'status', label: this.intl.t('storefront.common.status'), valuePath: 'status', cellComponent: 'storefront/promotion/chip-cell', width: '120px' },
            {
                id: 'redeemed-at',
                label: this.intl.t('storefront.promotions.redemptions.redeemed-at'),
                valuePath: 'redeemedAt',
                cellComponent: 'storefront/promotion/text-cell',
                muted: true,
                width: '170px',
            },
        ];
    }

    @task({ restartable: true }) *search({ target: { value } }) {
        if (isBlank(value)) {
            this.query = null;
            return;
        }

        yield timeout(250);
        this.page = 1;
        this.query = value;
    }

    @action resetFilters() {
        this.query = null;
        this.promotion = null;
        this.status = null;
        this.page = 1;
    }

    @action async viewOrder(redemption) {
        if (!redemption?.order_uuid) {
            return;
        }

        return this.storefrontOrderActions.viewOrder({ id: redemption.order_uuid, public_id: redemption.order_public_id });
    }

    @cached get registeredColumns() {
        return this.mergeRegisteredColumns('promotion-redemption', this.columns);
    }
}
