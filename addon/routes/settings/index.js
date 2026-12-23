import Route from '@ember/routing/route';
import { inject as service } from '@ember/service';

/** Settings open on the General page, as every settings page has its own address (and window title). */
export default class SettingsIndexRoute extends Route {
    @service hostRouter;

    redirect() {
        return this.hostRouter.replaceWith('console.storefront.settings.general');
    }
}
