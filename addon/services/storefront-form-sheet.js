import Service, { inject as service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { action, get, set, setProperties } from '@ember/object';
import { guidFor } from '@ember/object/internals';

/**
 * Opens Storefront's record forms (a store, location, hours, gateway, notification channel, catalog, category, network or customer) as sheets
 * that slide over the page, the way the canvas opens a record over its list. Sheets stack: a form
 * opened from a sheet sits on top of it.
 *
 * `show(component, options)` takes the same component and options as `modalsManager.show`, so the
 * actions services did not change shape: `confirm(modal, done)` gets an object with the modal API
 * it used (`startLoading`, `stopLoading`, `done`, `getOption`, `setOption`), `keepOpen`, `onConfirm`,
 * `onDecline` and `onFinish` behave as they did, and the form components read `@options`.
 *
 * The sheets render in `<Storefront::FormSheets />` (the Storefront application template). Opened when no Storefront page
 * is on screen, as when the console calls a Storefront action, the form falls back to the modal.
 */
export default class StorefrontFormSheetService extends Service {
    @service modalsManager;
    @tracked sheets = [];
    hosts = 0;

    /** A host (`<Storefront::FormSheets />`) is rendered and will show the sheets. */
    registerHost() {
        this.hosts++;
        return () => {
            this.hosts = Math.max(0, this.hosts - 1);
            if (this.hosts === 0) {
                this.sheets = [];
            }
        };
    }

    @action show(component, options = {}) {
        if (this.hosts === 0) {
            return this.modalsManager.show(component, options);
        }

        const sheet = { id: guidFor({}), component, options: { ...options } };
        sheet.modal = this.#modalFor(sheet);
        this.sheets = [...this.sheets, sheet];
        return sheet;
    }

    /** The form on top: the one whose fields the user is changing. */
    get top() {
        return this.sheets[this.sheets.length - 1] ?? null;
    }

    /** `modalsManager.getOption` for the form on top (the modal when the form fell back to one). */
    @action getOption(key, defaultValue = null) {
        if (!this.top) {
            return this.modalsManager.getOption(key, defaultValue);
        }

        return this.top.modal.getOption(key, defaultValue);
    }

    /** `modalsManager.setOption` for the form on top (the modal when the form fell back to one). */
    @action setOption(key, value) {
        if (!this.top) {
            return this.modalsManager.setOption(key, value);
        }

        return this.top.modal.setOption(key, value);
    }

    /** The accept button, as `modalsManager.onClickConfirmWithDone`. */
    @action confirm(sheet) {
        const done = () => this.done(sheet, 'onConfirm');
        const { confirm, keepOpen } = sheet.options;
        if (typeof confirm !== 'function') {
            return done();
        }

        const response = confirm(sheet.modal, done);
        if (keepOpen === true) {
            return;
        }
        if (response && typeof response.then === 'function') {
            return response.finally(done);
        }
    }

    /** Cancel, the × and Escape, as `modalsManager.onClickDeclineWithDone`; unsaved edits are put back. */
    @action decline(sheet) {
        const { decline, keepOpen, rollback, isLoading } = sheet.options;
        if (isLoading) {
            return;
        }

        const done = () => this.done(sheet, 'onDecline');
        if (typeof rollback === 'function') {
            rollback();
        }
        if (typeof decline !== 'function') {
            return done();
        }

        const response = decline(sheet.modal, done);
        if (keepOpen === true) {
            return;
        }
        if (response && typeof response.then === 'function') {
            return response.finally(done);
        }
        return done();
    }

    /** Closes the sheet and runs its `onConfirm`/`onDecline` and `onFinish` callbacks. */
    done(sheet, callbackName) {
        if (!this.sheets.includes(sheet)) {
            return;
        }

        this.sheets = this.sheets.filter((open) => open !== sheet);
        const callback = callbackName ? get(sheet.options, callbackName) : null;
        if (typeof callback === 'function') {
            callback(sheet.options);
        }
        if (typeof sheet.options.onFinish === 'function') {
            sheet.options.onFinish(sheet.options);
        }
    }

    #modalFor(sheet) {
        const { options } = sheet;
        return {
            startLoading: () => set(options, 'isLoading', true),
            stopLoading: () => set(options, 'isLoading', false),
            done: (callbackName = 'onConfirm') => Promise.resolve(this.done(sheet, callbackName)),
            getOption: (key, defaultValue = null) => {
                const value = get(options, key);
                return value === undefined ? defaultValue : value;
            },
            getOptions: (keys = []) => Object.fromEntries(keys.map((key) => [key, get(options, key)])),
            setOption: (key, value) => set(options, key, value),
            setOptions: (values = {}) => setProperties(options, values),
        };
    }
}
