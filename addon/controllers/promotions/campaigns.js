import BaseController from '@fleetbase/storefront-engine/controllers/base-controller';
import { tracked, cached } from '@glimmer/tracking';
import { inject as service } from '@ember/service';
import { action } from '@ember/object';
import { debounce } from '@ember/runloop';

export default class PromotionsCampaignsController extends BaseController {
    @service store;
    @service intl;
    @service storefront;
    @service modalsManager;
    @service notifications;
    @service crud;
    @service fetch;
    @service hostRouter;
    queryParams = this.registeredQueryParams('campaign', ['query', 'status', 'page']);

    @tracked query;
    @tracked status;
    @tracked page = 1;

    /** The status pills over the table; each filters the list on the server. */
    statusTabs = ['all', 'draft', 'scheduled', 'sending', 'sent', 'canceled'];

    get tabs() {
        const active = this.status ?? 'all';

        return this.statusTabs.map((id) => ({ id, label: this.intl.t(`storefront.promotions.statuses.${id}`), isActive: id === active }));
    }

    get hasFilters() {
        return Boolean(this.query || this.status || this.page > 1);
    }

    @action selectStatusTab(tab) {
        this.status = tab.id === 'all' ? undefined : tab.id;
        this.page = 1;
    }

    get columns() {
        return [
            {
                id: 'name',
                label: this.intl.t('storefront.promotions.common.name'),
                valuePath: 'name',
                metaPath: 'title',
                width: '28%',
                cellComponent: 'storefront/promotion/title-cell',
                action: this.editCampaign,
                resizable: true,
            },
            {
                id: 'status',
                label: this.intl.t('storefront.promotions.common.status'),
                valuePath: 'status',
                width: '12%',
                cellComponent: 'storefront/promotion/chip-cell',
                resizable: true,
            },
            {
                id: 'segment-name',
                label: this.intl.t('storefront.promotions.campaigns.audience'),
                valuePath: 'segment_name',
                width: '18%',
                cellComponent: 'storefront/promotion/text-cell',
                emptyText: this.intl.t('storefront.promotions.common.all-customers'),
                resizable: true,
            },
            {
                id: 'send-at-formatted',
                label: this.intl.t('storefront.promotions.campaigns.send-at'),
                valuePath: 'sendAtFormatted',
                width: '16%',
                cellComponent: 'storefront/promotion/text-cell',
                muted: true,
                resizable: true,
            },
            {
                id: 'targeted',
                label: this.intl.t('storefront.promotions.campaigns.targeted'),
                valuePath: 'targeted',
                width: '12%',
                cellComponent: 'storefront/promotion/text-cell',
                cellClassNames: 'storefront-promo-table__number',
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
                    { id: 'edit-campaign', label: this.intl.t('storefront.promotions.common.edit'), fn: this.editCampaign, permission: 'storefront update campaign' },
                    { id: 'send-campaign', label: this.intl.t('storefront.promotions.campaigns.send-now'), fn: this.sendCampaign, permission: 'storefront send campaign' },
                    { id: 'cancel-campaign', label: this.intl.t('storefront.promotions.campaigns.cancel-campaign'), fn: this.cancelCampaign, permission: 'storefront cancel campaign' },
                    { separator: true },
                    {
                        id: 'delete-campaign',
                        label: this.intl.t('storefront.promotions.common.delete'),
                        fn: this.deleteCampaign,
                        class: 'storefront-menu-item--danger',
                        permission: 'storefront delete campaign',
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
        this.status = undefined;
        this.page = 1;
    }

    /** The campaign open in the panel, and whether the save bar drafts, schedules or sends it. */
    @tracked panelCampaign = null;
    @tracked panelWhen = 'draft';

    @action createCampaign() {
        const campaign = this.store.createRecord('campaign', {
            owner_uuid: this.storefront.getContextOwner('id'),
            owner_type: this.storefront.contextOwnerType,
            channels: ['push', 'inbox'],
        });

        return this.openCampaign(campaign, 'draft');
    }

    @action editCampaign(campaign) {
        return this.openCampaign(campaign, campaign.status === 'scheduled' ? 'schedule' : 'draft');
    }

    openCampaign(campaign, when) {
        this.panelWhen = when;
        this.panelCampaign = campaign;
    }

    @action closeCampaignPanel() {
        this.panelCampaign = null;
    }

    @action onCampaignSaved() {
        return this.hostRouter.refresh();
    }

    @action sendCampaign(campaign) {
        this.modalsManager.confirm({
            title: this.intl.t('storefront.promotions.campaigns.send-now'),
            body: this.intl.t('storefront.promotions.campaigns.send-now-confirm'),
            confirm: async (modal) => {
                modal.startLoading();

                try {
                    await this.fetch.post(`campaigns/${campaign.id}/send`, {}, { namespace: 'storefront/int/v1' });
                    this.notifications.success(this.intl.t('storefront.promotions.campaigns.sent-success'));
                    this.hostRouter.refresh();
                    modal.done();
                } catch (error) {
                    this.notifications.serverError(error);
                    modal.stopLoading();
                }
            },
        });
    }

    @action cancelCampaign(campaign) {
        this.modalsManager.confirm({
            title: this.intl.t('storefront.promotions.campaigns.cancel-campaign'),
            body: this.intl.t('storefront.promotions.campaigns.cancel-confirm'),
            confirm: async (modal) => {
                modal.startLoading();

                try {
                    await this.fetch.post(`campaigns/${campaign.id}/cancel`, {}, { namespace: 'storefront/int/v1' });
                    this.notifications.success(this.intl.t('storefront.promotions.campaigns.canceled-success'));
                    this.hostRouter.refresh();
                    modal.done();
                } catch (error) {
                    this.notifications.serverError(error);
                    modal.stopLoading();
                }
            },
        });
    }

    @action deleteCampaign(campaign) {
        this.crud.delete(campaign, {
            onSuccess: () => this.hostRouter.refresh(),
        });
    }

    /**
     * The columns with what extensions registered under `storefront:campaign:table` merged in.
     *
     * @var {Array}
     */
    @cached get registeredColumns() {
        return this.mergeRegisteredColumns('campaign', this.columns);
    }

    /**
     * Toolbar buttons extensions registered under `storefront:campaign:table:actions`.
     *
     * @var {Array}
     */
    get registeredActionButtons() {
        return this.registeredTableActions('campaign');
    }
}
