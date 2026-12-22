import Component from '@glimmer/component';
import { shellState } from '@fleetbase/ember-ui/services/shell';

/**
 * `Storefront::TableLoading` — a table page's loading substate. On the canvas it draws what a
 * window draws for a table page on its way (`Skeleton::WindowTable`): the controls row, the filter
 * row and the rows, edge to edge, as Fleet-Ops' and Pallet's tables load. In the classic layout it
 * yields, so the page keeps its own `Skeleton::Page`.
 *
 * `@name` (its `data-test-storefront-loading`), `@columns`, `@rows`.
 */
export default class StorefrontTableLoadingComponent extends Component {
    get isCanvas() {
        return shellState.isCanvas;
    }
}
