import Component from '@glimmer/component';
import { inject as service } from '@ember/service';
import { promotionRuns } from '@fleetbase/storefront-engine/utils/promotion-summary';

/** `storefront/promotion/runs-cell` — when a promotion runs: "1 Dec – 31 Dec", "From 1 Dec" or "Always". */
export default class StorefrontPromotionRunsCellComponent extends Component {
    @service intl;

    get runs() {
        return promotionRuns(this.args.row, this.intl);
    }
}
