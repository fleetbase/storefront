import Component from '@glimmer/component';
import { action } from '@ember/object';
import { shellState } from '@fleetbase/ember-ui/services/shell';

export default class StorefrontProductCollectionComponent extends Component {
    get products() {
        return this.args.products ?? [];
    }

    get hasProducts() {
        return this.products.length > 0;
    }

    get isListView() {
        return this.args.viewMode === 'list';
    }

    /** On the canvas (S3) the grid is compact cards and the taskbar pages the list. */
    get isCanvas() {
        return shellState.isCanvas;
    }

    get isCompact() {
        return this.isCanvas && !this.isListView;
    }

    /** `selectedIds` is a Set from the products controller; an array works too. */
    isSelected = (product) => {
        const selected = this.args.selectedIds;
        return Boolean(selected?.has?.(product?.id) ?? selected?.includes?.(product?.id));
    };

    /** Whether anything is selected: the grid then shows every card's checkbox, not only on hover. */
    get isSelecting() {
        const selected = this.args.selectedIds;

        return Boolean(selected?.size ?? selected?.length);
    }

    get allSelected() {
        return this.hasProducts && this.products.every((product) => this.isSelected(product));
    }

    /** Header checkbox: selects every product on the page, or clears them when all are selected. */
    @action toggleAll() {
        const selectAll = !this.allSelected;

        for (const product of this.products) {
            if (this.isSelected(product) !== selectAll) {
                this.args.onToggleSelect?.(product);
            }
        }
    }
}
