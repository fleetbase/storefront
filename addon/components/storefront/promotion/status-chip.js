import Component from '@glimmer/component';
import promotionLifecycle from '@fleetbase/storefront-engine/utils/promotion-lifecycle';
import { PROMOTION_STATUS_TONES } from '@fleetbase/storefront-engine/utils/promotion-summary';

/**
 * `Storefront::Promotion::StatusChip` — `@promotion`'s lifecycle status (or `@status`) as a pill.
 */
export default class StorefrontPromotionStatusChipComponent extends Component {
    get status() {
        return this.args.status ?? promotionLifecycle(this.args.promotion);
    }

    get tone() {
        return PROMOTION_STATUS_TONES[this.status] ?? 'muted';
    }
}
