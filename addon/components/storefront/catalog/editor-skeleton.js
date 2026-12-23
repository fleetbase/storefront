import Component from '@glimmer/component';
import { inject as service } from '@ember/service';
import { action } from '@ember/object';

/** `Storefront::Catalog::EditorSkeleton` — the catalog editor sheet while it loads; closing it goes back to the catalogs. */
export default class StorefrontCatalogEditorSkeletonComponent extends Component {
    @service hostRouter;

    @action close() {
        return this.hostRouter.transitionTo('console.storefront.catalogs.index');
    }
}
