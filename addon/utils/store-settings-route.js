import Route from '@ember/routing/route';
import { inject as service } from '@ember/service';

/**
 * A settings page that edits the active store. Every one of them edits the same record, so the
 * controller notes its saved values on entry (see `RecordSettingsController#prepare`).
 */
export default class StoreSettingsRoute extends Route {
    @service store;
    @service currentUser;
    @service intl;
    @service abilities;
    @service hostRouter;
    @service notifications;

    beforeModel() {
        if (this.abilities.cannot('storefront view settings')) {
            this.notifications.warning(this.intl.t('common.unauthorized-access'));
            return this.hostRouter.transitionTo('console');
        }
    }

    model() {
        return this.store.peekRecord('store', this.currentUser.getOption('activeStorefront'));
    }

    setupController(controller) {
        super.setupController(...arguments);
        controller.prepare();
    }
}
