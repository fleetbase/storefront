import Controller from '@ember/controller';
import { inject as service } from '@ember/service';
import { alias } from '@ember/object/computed';
import { action } from '@ember/object';
import Point from '@fleetbase/fleetops-data/utils/geojson/point';

export default class SettingsLocationsController extends Controller {
    /**
     * Inject the `notifications` service
     *
     * @var {Service}
     */
    @service notifications;

    /**
     * Inject the `intl` service
     *
     * @var {Service}
     */
    @service intl;

    /**
     * Inject the `modals-manager` service
     *
     * @var {Service}
     */
    @service modalsManager;
    @service storefrontFormSheet;

    /**
     * Inject the `crud` service
     *
     * @var {Service}
     */
    @service crud;

    /**
     * Inject the `store` service
     *
     * @var {Service}
     */
    @service store;

    /**
     * Inject the `hostRouter` service
     *
     * @var {Service}
     */
    @service hostRouter;

    /**
     * Inject the `storefront` service
     *
     * @var {Service}
     */
    @service storefront;

    @alias('storefront.activeStore') activeStore;

    daysOfTheWeek = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

    /**
     * Create a new store location
     *
     * @void
     */
    @action createNewLocation() {
        const place = this.store.createRecord('place');
        const storeLocation = this.store.createRecord('store-location', {
            store_uuid: this.activeStore.id,
            place,
        });

        return this.editStoreLocation(storeLocation, {
            title: this.intl.t('storefront.settings.locations.new-store-location'),
            acceptButtonText: this.intl.t('storefront.settings.locations.add-new-location'),
            acceptButtonIcon: 'save',
        });
    }

    @action async editStoreLocation(storeLocation, options = {}) {
        await storeLocation.loadPlace();

        let { place } = storeLocation;

        if (!place) {
            place = this.store.createRecord('place', {
                name: storeLocation.name,
            });
        }

        this.storefrontFormSheet.show('modals/store-location-form', {
            title: this.intl.t('storefront.settings.locations.edit-store-location'),
            acceptButtonText: this.intl.t('storefront.settings.locations.save-changes'),
            acceptButtonIcon: 'save',
            place,
            autocomplete: (selected) => {
                const coordinatesInputComponent = this.storefrontFormSheet.getOption('coordinatesInputComponent');

                place.setProperties({ ...selected });

                if (coordinatesInputComponent) {
                    const [longitude, latitude] = selected.location.coordinates;
                    coordinatesInputComponent.updateCoordinates(latitude, longitude);
                }
            },
            setCoordinatesInput: (coordinatesInputComponent) => {
                this.storefrontFormSheet.setOption('coordinatesInputComponent', coordinatesInputComponent);
            },
            updatePlaceCoordinates: ({ latitude, longitude }) => {
                const location = new Point(longitude, latitude);

                place.setProperties({ location });
            },
            // A cancelled create left its new location and place in the store.
            onDecline: () => {
                if (place.isNew) {
                    place.rollbackAttributes();
                }
                if (storeLocation.isNew) {
                    storeLocation.rollbackAttributes();
                }
            },
            confirm: (modal) => {
                modal.startLoading();

                return place.save().then((place) => {
                    storeLocation.setProperties({
                        place_uuid: place.id,
                        name: place.name,
                    });

                    return storeLocation
                        .save()
                        .then((storeLocation) => {
                            storeLocation.setProperties({
                                place,
                            });
                            this.notifications.success(`${place.get('name') || place.get('street1')} store location saved.`);
                            return this.hostRouter.refresh();
                        })
                        .catch((error) => {
                            modal.stopLoading();
                            this.notifications.serverError(error);
                        });
                });
            },
            ...options,
        });
    }

    @action removeStoreLocation(storeLocation) {
        this.modalsManager.confirm({
            title: this.intl.t('storefront.settings.locations.remove-this-store-location'),
            body: this.intl.t('storefront.settings.locations.solely-accosciated-location'),
            confirm: (modal) => {
                modal.startLoading();

                return storeLocation.destroyRecord();
            },
        });
    }

    /**
     * Create a new store location
     *
     * @void
     */
    @action addHours(storeLocation, day) {
        const storeHours = this.store.createRecord('store-hour', {
            store_location_uuid: storeLocation.id,
            day_of_week: day,
        });

        this.storefrontFormSheet.show('modals/add-store-hours', {
            title: this.intl.t('storefront.settings.locations.new-store-hour', { day }),
            acceptButtonText: this.intl.t('storefront.settings.locations.add-hours'),
            acceptButtonIcon: 'save',
            storeHours,
            // A cancelled add left its new hours record in the store.
            onDecline: () => {
                if (storeHours.isNew) {
                    storeHours.rollbackAttributes();
                }
            },
            confirm: (modal) => {
                modal.startLoading();

                return storeHours.save().then((storeHours) => {
                    storeLocation.hours.pushObject(storeHours);
                    this.notifications.success(this.intl.t('storefront.settings.locations.store-hour-added', { day }));
                });
            },
        });
    }

    @action removeHours(storeHours) {
        this.modalsManager.confirm({
            title: this.intl.t('storefront.settings.locations.remove-these-hour'),
            body: this.intl.t('storefront.settings.locations.update-schedule-location'),
            confirm: (modal) => {
                modal.startLoading();

                return storeHours.destroyRecord();
            },
        });
    }
}
