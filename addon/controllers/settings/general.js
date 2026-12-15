import StoreSettingsController from '../../utils/store-settings-controller';
import { tracked } from '@glimmer/tracking';
import { inject as service } from '@ember/service';
import { action } from '@ember/object';
import { isArray } from '@ember/array';

/** The store's General settings: name, description, tags, defaults, contact, and deleting the store. */
export default class SettingsGeneralController extends StoreSettingsController {
    @service modalsManager;
    @service store;
    @service storefront;

    @tracked orderConfigs = [];

    /** IANA zones the browser knows, with the store's current zone kept even when the list lacks it. */
    get timezones() {
        let zones = [];

        try {
            zones = Intl.supportedValuesOf('timeZone');
        } catch {
            zones = ['UTC'];
        }

        const current = this.model?.timezone;

        return current && !zones.includes(current) ? [current, ...zones] : zones;
    }

    @action addTag(tag) {
        if (!isArray(this.model.tags)) {
            this.model.set('tags', []);
        }

        this.model.tags.pushObject(tag);
    }

    @action removeTag(index) {
        this.model.tags?.removeAt(index);
    }

    /**
     * Deletes the store after confirmation, then lands on the next store the
     * organisation has or on the first-store flow when none is left.
     */
    @action deleteStore() {
        const store = this.model;

        this.modalsManager.confirm({
            title: this.intl.t('storefront.settings.danger.confirm-title', { name: store.name }),
            body: this.intl.t('storefront.settings.danger.confirm-body'),
            acceptButtonText: this.intl.t('storefront.settings.danger.delete-button'),
            acceptButtonType: 'danger',
            acceptButtonIcon: 'trash',
            confirm: async (modal) => {
                modal.startLoading();

                try {
                    await store.destroyRecord();
                } catch (error) {
                    modal.stopLoading();
                    this.notifications.serverError(error);
                    return;
                }

                this.notifications.success(this.intl.t('storefront.settings.danger.deleted', { name: store.name }));

                const remaining = this.store.peekAll('store').filter((record) => !record.isDeleted && record.id !== store.id);

                if (remaining.length) {
                    this.storefront.setActiveStorefront(remaining[0]);
                    await this.hostRouter.transitionTo('console.storefront.home');
                    return this.hostRouter.refresh();
                }

                await this.hostRouter.transitionTo('console.storefront.home');
                return this.storefront.createFirstStore();
            },
        });
    }
}
