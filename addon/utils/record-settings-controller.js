import Controller from '@ember/controller';
import { tracked } from '@glimmer/tracking';
import { inject as service } from '@ember/service';
import { action } from '@ember/object';
import { isArray } from '@ember/array';
import { getOwner } from '@ember/application';
import { task } from 'ember-concurrency';

/**
 * What the record's `options` and `alertable` were when last saved. Both are objects changed in
 * place (`options.tips_enabled`), which Ember Data does not track, so a discard puts them back from
 * here. One per record: its settings pages are routes of their own and share it.
 */
const SAVED = new WeakMap();

function savedValues(record) {
    return { options: JSON.stringify(record?.options ?? {}), alertable: JSON.stringify(record?.alertable ?? {}) };
}

/**
 * The base of the settings pages that edit one record, a store's or a network's (General, Branding,
 * Checkout rules, Alerts, Order messages). Each page is a settings route of its own: the canvas
 * settings bar saves with `saveSettings` and discards with `discardSettings`. Saving saves the whole
 * record, so it saves what was changed on the record's other settings pages too, and clears their
 * "Edited" tags; a discard puts all of it back.
 *
 * A subclass names `settingsRoutePrefix` (the routes that share the record), `uploadKeyType` and
 * `savedMessage`.
 *
 * @class RecordSettingsController
 */
export default class RecordSettingsController extends Controller {
    @service notifications;
    @service intl;
    @service fetch;
    @service hostRouter;

    /** Route name prefix of the record's settings pages, e.g. `console.storefront.settings.`. */
    settingsRoutePrefix = '';
    /** The upload's `key_type`: `storefront:store` or `storefront:network`. */
    uploadKeyType = 'storefront:store';
    savedMessageKey = 'storefront.settings.save-bar.saved-toast';

    /** What is typed in the quick replies boxes, kept as typed until saved or discarded. */
    @tracked repliesDrafts = {};

    /** The console's settings drafts (the rail's "Edited" tags); a host service, not one the engine shares. */
    get settingsDraft() {
        return getOwner(this.hostRouter)?.lookup?.('service:settings-draft') ?? null;
    }

    /** The record's settings pages with unsaved changes. */
    get editedRoutes() {
        const changes = this.settingsDraft?.changes ?? {};

        return Object.keys(changes).filter((route) => route.startsWith(this.settingsRoutePrefix) && changes[route]?.length);
    }

    /** Called by the page's route: notes the saved values, unless a sibling page holds unsaved changes. */
    prepare() {
        if (this.model && (!SAVED.has(this.model) || this.editedRoutes.length === 0)) {
            SAVED.set(this.model, savedValues(this.model));
        }
    }

    #forgetEdits() {
        for (const route of this.editedRoutes) {
            this.settingsDraft.clear(route);
        }
    }

    // ── Values ────────────────────────────────────────────────────────────

    /** Toggles, selects and pickers that set a value through an action rather than a bound input. */
    @action setAttribute(key, value) {
        this.model.set(key, value);
    }

    @action setOption(key, value) {
        if (!this.model.options || typeof this.model.options !== 'object') {
            this.model.set('options', {});
        }

        this.model.set(`options.${key}`, value);
    }

    /** How stores show on the app's map: an icon (store, warehouse, factory) or the store's logo. */
    get mapMarkers() {
        return ['store', 'warehouse', 'factory', 'logo'].map((value) => ({ value, name: this.intl.t(`storefront.settings.index.map-marker-${value}`) }));
    }

    get mapMarker() {
        return this.mapMarkers.find((option) => option.value === (this.model?.options?.map_marker ?? 'store'));
    }

    @action setMapMarker(option) {
        this.setOption('map_marker', (option?.value ?? option) || 'store');
    }

    @action makeAlertable(reason, models) {
        if (!this.model.alertable || typeof this.model.alertable !== 'object' || isArray(this.model.alertable)) {
            this.model.set('alertable', {});
        }

        this.model.set(
            `alertable.${reason}`,
            models.map((model) => model.serialize())
        );
    }

    /** A list of quick replies as the text box shows it: one per line. */
    repliesText(key) {
        if (key in this.repliesDrafts) {
            return this.repliesDrafts[key];
        }
        const replies = this.model?.options?.[key];

        return isArray(replies) ? replies.join('\n') : '';
    }

    /** One reply per line; blank lines dropped, and none at all keeps the defaults. */
    @action setReplies(key, event) {
        const text = String(event?.target?.value ?? '');
        this.repliesDrafts = { ...this.repliesDrafts, [key]: text };
        const replies = text
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean);

        this.setOption(key, replies.length ? replies : null);
    }

    @action uploadFile(type, file) {
        const prefix = type.replace('storefront_', '');

        this.fetch.uploadFile.perform(
            file,
            {
                path: `uploads/storefront/${this.model.id}/${type}`,
                key_uuid: this.model.id,
                key_type: this.uploadKeyType,
                type,
            },
            (uploadedFile) => {
                this.model.setProperties({
                    [`${prefix}_uuid`]: uploadedFile.id,
                    [`${prefix}_url`]: uploadedFile.url,
                    [prefix]: uploadedFile,
                });
            }
        );
    }

    // ── Save and discard (the canvas settings bar) ────────────────────────

    /** Saves the record; a failure is reported and thrown, so the settings bar keeps the changes. */
    @task *saveSettings() {
        try {
            yield this.model.save();
        } catch (error) {
            this.notifications.serverError(error);
            throw error;
        }

        this.repliesDrafts = {};
        SAVED.set(this.model, savedValues(this.model));
        this.#forgetEdits();
        this.notifications.success(this.intl.t(this.savedMessageKey));
    }

    @action discardSettings() {
        const saved = SAVED.get(this.model);
        this.repliesDrafts = {};
        this.model.rollbackAttributes();

        if (saved) {
            this.model.set('options', JSON.parse(saved.options));
            this.model.set('alertable', JSON.parse(saved.alertable));
        }

        this.#forgetEdits();
    }
}
