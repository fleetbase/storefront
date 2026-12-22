import StoreSettingsController from '../../utils/store-settings-controller';
import { tracked } from '@glimmer/tracking';
import { inject as service } from '@ember/service';
import { action } from '@ember/object';

/** The store's Branding settings: logo, backdrop, map marker, and its images and videos (saved as they upload). */
export default class SettingsBrandingController extends StoreSettingsController {
    @service storefront;

    @tracked uploadQueue = [];
    acceptedFileTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'video/mp4', 'video/quicktime', 'video/x-msvideo', 'video/x-flv', 'video/x-ms-wmv'];

    @action queueFile(file) {
        this.uploadQueue.pushObject(file);
        this.fetch.uploadFile.perform(
            file,
            {
                path: `uploads/storefront/${this.model.id}/media`,
                key_uuid: this.model.id,
                key_type: 'storefront:store',
                type: 'storefront_store_media',
            },
            (uploadedFile) => {
                this.model.files.pushObject(uploadedFile);
                this.uploadQueue.removeObject(file);
            },
            () => {
                this.uploadQueue.removeObject(file);
            }
        );
    }

    @action removeFile(file) {
        if (file.queue) {
            file.queue.remove(file);
        }

        if (file.model) {
            file.model.destroyRecord();
        }

        this.uploadQueue.removeObject(file);
    }
}
