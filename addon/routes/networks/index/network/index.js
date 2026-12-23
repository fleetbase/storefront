import Route from '@ember/routing/route';
import { inject as service } from '@ember/service';
import { hash } from 'rsvp';

/**
 * The network overview: members, invitations, the last seven days of orders and revenue.
 */
export default class NetworksIndexNetworkIndexRoute extends Route {
    @service fetch;
    @service notifications;
    @service contextBar;
    @service hostRouter;

    get network() {
        return this.modelFor('networks.index.network');
    }

    model() {
        const { network } = this;

        return hash({
            network,
            overview: this.fetch.get(`networks/${network.id}/overview`, {}, { namespace: 'storefront/int/v1' }).catch(() => null),
            invitations: this.fetch.get(`networks/${network.id}/invitations`, {}, { namespace: 'storefront/int/v1' }).catch(() => []),
        });
    }

    setupController(controller, model, transition) {
        super.setupController(...arguments);
        controller.network = model.network;
        controller.overview = model.overview;
        controller.invitations = model.invitations ?? [];
        transition?.then?.(() => this.nameNetworkCrumb(model.network));
    }

    /**
     * The network's crumb takes its name (Storefront › … › Networks › Fleetbase Marketplace), and with it the
     * window bar and the taskbar tab, which the dock's "Overview" page title would otherwise name. The crumbs
     * are the defaults with that one label changed, so the switcher crumb keeps its menu; the next page clears them.
     */
    nameNetworkCrumb(network) {
        const contextBar = this.contextBar;

        if (typeof contextBar?.setCrumbs !== 'function' || !network?.name || this.hostRouter.currentRouteName !== 'console.storefront.networks.index.network.index') {
            return;
        }

        contextBar.setCrumbs(
            (contextBar.defaultCrumbs ?? []).map((crumb) => (crumb.route === 'console.storefront.networks.index.network' ? { ...crumb, label: network.name, tabTitle: network.name } : crumb))
        );
    }
}
