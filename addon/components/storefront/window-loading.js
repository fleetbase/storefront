import Component from '@glimmer/component';
import { shellState } from '@fleetbase/ember-ui/services/shell';

/**
 * `Storefront::WindowLoading` — yields `isCanvas`: a loading substate draws the page as its
 * window shows it on the canvas (no page header of its own, the window has a bar) and keeps
 * its `Skeleton::Page` in the classic layout.
 */
export default class StorefrontWindowLoadingComponent extends Component {
    get isCanvas() {
        return shellState.isCanvas;
    }
}
