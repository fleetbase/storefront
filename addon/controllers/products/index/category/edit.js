import ProductsIndexCategoryNewController from './new';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
import { inject as controller } from '@ember/controller';
import { inject as service } from '@ember/service';
import { task } from 'ember-concurrency';
import { filterHasManyForNewRecords } from '../../../../serializers/product';

export default class ProductsIndexCategoryEditController extends ProductsIndexCategoryNewController {
    @service intl;
    @controller('products.index') productsIndexController;
    @tracked product;
    /** The list this product was opened from (`products.index.category` or `products.index.index`), set by the route. */
    @tracked listRouteName = 'products.index.category';
    /** That list's products (the page on screen), set by the route. */
    @tracked listModel = null;
    @tracked overlayActionButtonTitle = this.intl.t('storefront.products.form.save');
    @tracked overlayActionButtonIcon = 'save';
    @tracked overlayExitButtonTitle = this.intl.t('common.done');
    abilityPermission = 'storefront update product';

    get overlayTitle() {
        return `Edit ${this.product.name}`;
    }

    @task *saveProduct() {
        let savedProduct;
        try {
            savedProduct = yield this.product.serializeMeta().save();
        } catch (error) {
            return this.notifications.serverError(error);
        }
        this.product = filterHasManyForNewRecords(savedProduct, ['variants', 'addon_categories', 'hours']);
        this.notifications.success(this.intl.t('storefront.products.index.edit.changes-saved'));
    }

    /** The classic overlay's header passes `{ closeOverlay }`; the canvas sheet's × passes nothing and closes as the page leaves. */
    @action transitionBack({ closeOverlay = (done) => done() } = {}) {
        if (this.isSaving) {
            return;
        }

        if (this.product.hasDirtyAttributes) {
            // details have been added warn user it will lost
            return this.modalsManager.confirm({
                title: this.intl.t('storefront.products.index.edit.title'),
                body: this.intl.t('storefront.products.index.edit.body'),
                confirm: (modal) => {
                    modal.done();
                    return this.exit(closeOverlay);
                },
            });
        }

        return this.exit(closeOverlay);
    }

    @action exit(closeOverlay) {
        return closeOverlay(() => {
            window.history.back();
        });
    }

    /** The products of the list behind the sheet, in its view, category, filters and sort. */
    get siblings() {
        return this.listModel?.toArray?.() ?? [];
    }

    get position() {
        const id = this.product?.id;

        return id ? this.siblings.findIndex((product) => product.id === id) : -1;
    }

    get previousProduct() {
        return this.position > 0 ? this.siblings[this.position - 1] : null;
    }

    get nextProduct() {
        return this.position > -1 ? (this.siblings[this.position + 1] ?? null) : null;
    }

    /** "3 of 12 in Бууз": the place in the whole list, counting earlier pages. */
    get stepLabel() {
        if (this.position === -1) {
            return null;
        }

        const meta = this.listModel?.meta ?? {};
        const from = Number(meta.from ?? 1) || 1;
        const total = Number(meta.total ?? this.siblings.length) || this.siblings.length;

        return this.intl.t('storefront.products.canvas.step-position', { n: from + this.position, total, where: this.productsIndexController?.listTitle ?? '' });
    }

    /** Steps to the previous (-1) or next (1) product; unsaved changes are asked about first, as when closing. */
    @action step(delta) {
        const target = delta < 0 ? this.previousProduct : this.nextProduct;

        if (!target || this.isSaving || this.saveProduct.isRunning) {
            return;
        }

        // Replaced, not pushed, so that closing the sheet (history back) still returns to the list.
        const go = () => this.hostRouter.replaceWith(`console.storefront.${this.listRouteName}.edit`, target.public_id);

        if (this.product.hasDirtyAttributes) {
            return this.modalsManager.confirm({
                title: this.intl.t('storefront.products.index.edit.title'),
                body: this.intl.t('storefront.products.index.edit.body'),
                confirm: (modal) => {
                    modal.done();
                    this.discardChanges();
                    return go();
                },
            });
        }

        return go();
    }

    /** K / J (and ‹ / ›) step through the list, unless typing, with a modifier held, or under a dialog. */
    @action onStepKey(event) {
        const delta = { k: -1, j: 1, '[': -1, ']': 1 }[String(event.key).toLowerCase()];
        const target = event.target;

        if (!delta || event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) {
            return;
        }

        if (target?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"], .ember-power-select-dropdown, .ql-editor')) {
            return;
        }

        if (this.modalsManager.modalIsOpened) {
            return;
        }

        event.preventDefault();
        this.step(delta);
    }

    @action bindStepKeys() {
        document.addEventListener('keydown', this.onStepKey);
    }

    @action unbindStepKeys() {
        document.removeEventListener('keydown', this.onStepKey);
    }

    @action removeFile(file) {
        this.product.files.removeObject(file);
    }
}
