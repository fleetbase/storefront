import Component from '@glimmer/component';
import { action } from '@ember/object';

/**
 * `storefront/catalog/name-cell` — the catalogs table's Catalog column: the name opens the
 * catalog through `@column.action`, its description sits under it.
 */
export default class StorefrontCatalogNameCellComponent extends Component {
    @action open(event) {
        event?.preventDefault?.();
        this.args.column?.action?.(this.args.row);
    }
}
