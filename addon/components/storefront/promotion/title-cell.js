import Component from '@glimmer/component';
import { action, get } from '@ember/object';

/**
 * `storefront/promotion/title-cell` — a hub table's Name column for campaigns, segments and
 * redemptions: the value at `@column.valuePath` (a link when the column has an `action`) and,
 * under it, the value at `@column.metaPath`.
 */
export default class StorefrontPromotionTitleCellComponent extends Component {
    get meta() {
        const path = this.args.column?.metaPath;

        return path ? get(this.args.row, path) : null;
    }

    @action open(event) {
        event?.preventDefault?.();
        this.args.column?.action?.(this.args.row);
    }
}
