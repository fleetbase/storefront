import Component from '@glimmer/component';
import { inject as service } from '@ember/service';

/**
 * A segmented control for switching between views (grid/list, grouped/flat, cards/table,
 * delivery/pickup). `@options`: `[{ id, label?, icon?, title? }]`, `@value`: the active id,
 * `@onChange(id)`.
 *
 * `@page`: the toggle switches the page's view. On the canvas it is then the page's floating
 * view switch in the top row (`Layout::ViewSwitch`, as Fleet-Ops' pages have), not a control
 * in the page header. A toggle inside a form or a card leaves `@page` off and stays where it is.
 */
export default class StorefrontViewToggleComponent extends Component {
    @service shell;

    get isCanvasSwitch() {
        return Boolean(this.args.page && this.shell?.isCanvas);
    }

    /** The options as the view switch's views: each needs a label, so an icon-only option uses its title. */
    get views() {
        return (this.args.options ?? []).map((option) => ({ id: option.id, label: option.label ?? option.title ?? option.id }));
    }
}
