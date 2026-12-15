import Component from '@glimmer/component';
import { inject as service } from '@ember/service';
import { registerDestructor } from '@ember/destroyable';

/**
 * `<Storefront::FormSheets />` — renders the forms `storefrontFormSheet.show` opened, each a sheet
 * over the page (`Layout::OverlaySheet`: a `Sheet` on the canvas, the right-hand overlay in the
 * classic layout). While it is rendered the service opens sheets; otherwise it falls back to modals.
 */
export default class StorefrontFormSheetsComponent extends Component {
    @service('storefront-form-sheet') formSheet;

    constructor() {
        super(...arguments);
        registerDestructor(this, this.formSheet.registerHost());
    }
}
