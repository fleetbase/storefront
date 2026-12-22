import BaseController from '@fleetbase/storefront-engine/controllers/base-controller';
import { tracked, cached } from '@glimmer/tracking';
import { inject as service } from '@ember/service';
import { action } from '@ember/object';
import { debounce } from '@ember/runloop';

export default class PromotionsSegmentsController extends BaseController {
    @service store;
    @service intl;
    @service storefront;
    @service modalsManager;
    @service notifications;
    @service crud;
    @service hostRouter;
    queryParams = this.registeredQueryParams('customer-segment', ['query', 'page']);

    @tracked query;
    @tracked page = 1;

    get hasFilters() {
        return Boolean(this.query || this.page > 1);
    }

    get columns() {
        return [
            {
                id: 'name',
                label: this.intl.t('storefront.promotions.common.name'),
                valuePath: 'name',
                metaPath: 'description',
                width: '50%',
                cellComponent: 'storefront/promotion/title-cell',
                action: this.editSegment,
                resizable: true,
            },
            {
                id: 'rule-count',
                label: this.intl.t('storefront.promotions.segments.rules'),
                valuePath: 'ruleCount',
                width: '15%',
                cellComponent: 'storefront/promotion/count-cell',
                cellClassNames: 'storefront-promo-table__number',
                resizable: true,
            },
            {
                id: 'updated',
                label: this.intl.t('storefront.promotions.common.updated'),
                valuePath: 'updatedAt',
                width: '20%',
                cellComponent: 'storefront/promotion/text-cell',
                muted: true,
                resizable: true,
            },
            {
                id: 'row-actions',
                label: '',
                cellComponent: 'table/cell/dropdown',
                ddButtonText: false,
                ddButtonIcon: 'ellipsis-h',
                ddButtonIconPrefix: 'fas',
                ddMenuLabel: this.intl.t('storefront.promotions.list.actions'),
                cellClassNames: 'overflow-visible',
                wrapperClass: 'flex items-center justify-end mx-2',
                sticky: 'right',
                width: 60,
                actions: [
                    { id: 'edit-segment', label: this.intl.t('storefront.promotions.common.edit'), fn: this.editSegment, permission: 'storefront update customer-segment' },
                    { separator: true },
                    {
                        id: 'delete-segment',
                        label: this.intl.t('storefront.promotions.common.delete'),
                        fn: this.deleteSegment,
                        class: 'storefront-menu-item--danger',
                        permission: 'storefront delete customer-segment',
                    },
                ],
            },
        ];
    }

    @action search({ target }) {
        debounce(this, this.setQuery, target.value, 300);
    }

    setQuery(query) {
        this.query = query;
        this.page = 1;
    }

    @action resetFilters() {
        this.query = undefined;
        this.page = 1;
    }

    /** The segment open in the panel. */
    @tracked panelSegment = null;

    get panelCurrency() {
        return this.storefront.getContextOwner('currency');
    }

    @action createSegment() {
        const segment = this.store.createRecord('customer-segment', {
            owner_uuid: this.storefront.getContextOwner('id'),
            owner_type: this.storefront.contextOwnerType,
            rules: {},
        });

        this.panelSegment = segment;
    }

    @action editSegment(segment) {
        this.panelSegment = segment;
    }

    @action closeSegmentPanel() {
        this.panelSegment = null;
    }

    @action onSegmentSaved() {
        return this.hostRouter.refresh();
    }

    @action deleteSegment(segment) {
        this.crud.delete(segment, {
            onSuccess: () => this.hostRouter.refresh(),
        });
    }

    /**
     * The columns with what extensions registered under `storefront:customer-segment:table` merged in.
     *
     * @var {Array}
     */
    @cached get registeredColumns() {
        return this.mergeRegisteredColumns('customer-segment', this.columns);
    }

    /**
     * Toolbar buttons extensions registered under `storefront:customer-segment:table:actions`.
     *
     * @var {Array}
     */
    get registeredActionButtons() {
        return this.registeredTableActions('customer-segment');
    }
}
