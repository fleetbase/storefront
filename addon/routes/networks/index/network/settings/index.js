import Route from '@ember/routing/route';
import { inject as service } from '@ember/service';

/** A network's settings open on its General page. */
export default class NetworksIndexNetworkSettingsIndexRoute extends Route {
    @service hostRouter;

    redirect() {
        return this.hostRouter.replaceWith('console.storefront.networks.index.network.settings.general');
    }
}
