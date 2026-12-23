import Component from '@glimmer/component';
import truckPresence from '../../../utils/truck-presence';

/** A truck's presence (serving, no catalog, inactive) as a table cell. */
export default class StorefrontTruckPresenceCellComponent extends Component {
    get presence() {
        return truckPresence(this.args.row);
    }
}
