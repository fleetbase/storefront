import Component from '@glimmer/component';
import { tracked } from '@glimmer/tracking';
import { registerDestructor } from '@ember/destroyable';
import { ExtensionComponent } from '@fleetbase/ember-core/contracts';

const ENGINE = '@fleetbase/storefront-engine';

/** One of Storefront's screens in Pallet, by its name under `components/product`. */
export const screen = (name) => new ExtensionComponent(ENGINE, `product/${name}`);

/**
 * Opens the flow that links Pallet products to Storefront, one after the other. `host` is any of Pallet's screens; `find`
 * is the Storefront product to look for, `{ store, query }`.
 */
export const openLink = (host, products, find = null) =>
    host.flow.sheet(screen('pallet-link'), { products, find }, { width: 900, label: host.intl.t('storefront.pallet.link-to-storefront') });

/**
 * A Storefront screen that Pallet draws. Pallet hands over `@host` (its server, sheets and formats) and `@kit` (its
 * components), so nothing here needs Pallet to be installed. `act` and `read` work as on Pallet's own screens.
 */
export default class PalletScreen extends Component {
    @tracked error = null;
    @tracked busy = null;
    @tracked loadError = null;
    #reads = {};

    get host() {
        return this.args.host;
    }

    get api() {
        return this.host.api;
    }

    /** Storefront's own server, for what it knows of Pallet's products. */
    get stores() {
        return this.api.within('storefront/int/v1/pallet');
    }

    get flow() {
        return this.host.flow;
    }

    get f() {
        return this.host.f;
    }

    get intl() {
        return this.host.intl;
    }

    get hostRouter() {
        return this.host.hostRouter;
    }

    get currentUser() {
        return this.host.currentUser;
    }

    openRoute = (...args) => this.host.openRoute(...args);

    listen(topics, fn) {
        [topics].flat().forEach((topic) =>
            registerDestructor(
                this,
                this.api.on(topic, () => !this.isDestroying && fn())
            )
        );
    }

    /** Runs an action once at a time. A refusal lands in `error` and comes back as undefined. */
    async act(name, fn) {
        if (this.busy) {
            return undefined;
        }
        this.busy = name;
        this.error = null;
        try {
            return (await fn()) ?? true;
        } catch (error) {
            if (!this.isDestroying) {
                this.error = this.api.message(error);
                this.refusal = error?.payload ?? error;
            }
            return undefined;
        } finally {
            if (!this.isDestroying) {
                this.busy = null;
            }
        }
    }

    /** Reads something into a tracked field, dropping an answer that a newer question has overtaken. */
    async read(field, fn) {
        const token = {};
        this.#reads[field] = token;
        const isCurrent = () => !this.isDestroying && this.#reads[field] === token;
        try {
            const value = await fn();
            if (isCurrent()) {
                this[field] = value;
            }
            return value;
        } catch (error) {
            if (isCurrent()) {
                this.loadError = this.api.message(error);
            }
            return undefined;
        }
    }

    put(field, key, value) {
        this[field] = { ...this[field], [key]: value };
        this.error = null;
    }

    bind = (field, key) => (event) => this.put(field, key, event.target.type === 'checkbox' ? event.target.checked : event.target.value);
}

export { tracked };
