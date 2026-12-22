import { registerDestructor } from '@ember/destroyable';

/**
 * Listens to an Evented service's event for as long as `owner` (a component) lives.
 *
 * Widgets subscribe to the storefront and dashboard services, which are singletons: a
 * listener added with `on` alone outlives the widget, so every remount of the dashboard
 * left its handlers (and the destroyed widget they close over) behind.
 *
 * @param {Object} owner The destroyable the listener belongs to.
 * @param {Object} emitter An Evented object.
 * @param {String} event
 * @param {Function} handler
 */
export default function listenWhileAlive(owner, emitter, event, handler) {
    emitter.on(event, handler);
    registerDestructor(owner, () => emitter.off(event, handler));
}
