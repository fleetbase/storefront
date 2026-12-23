import Component from '@glimmer/component';
import { inject as service } from '@ember/service';
import { action } from '@ember/object';
import { promotionSummary } from '@fleetbase/storefront-engine/utils/promotion-summary';

/**
 * `storefront/promotion/name-cell` — the promotions table's Name column: the name opens the
 * promotion (`@column.action`), the line under it says what it gives and to whom.
 */
export default class StorefrontPromotionNameCellComponent extends Component {
    @service intl;

    get summary() {
        return promotionSummary(this.args.row, this.intl);
    }

    @action open(event) {
        event?.preventDefault?.();
        this.args.column?.action?.(this.args.row);
    }
}
