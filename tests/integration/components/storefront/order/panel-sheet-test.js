import { module, test } from 'qunit';
import { setupRenderingTest } from 'dummy/tests/helpers';
import { setupIntl } from 'ember-intl/test-support';
import { render, click, fillIn, find, settled } from '@ember/test-helpers';
import { hbs } from 'ember-cli-htmlbars';
import Service from '@ember/service';
import { shellState } from '@fleetbase/ember-ui/services/shell';

/** The messages render outside the test's container, where the helpers' selectors do not look. */
const onPage = (selector) => document.querySelector(selector);

/** The order panel's header and messages: in a sheet on the canvas, in the overlay on the classic layout. */
module('Integration | Component | storefront/order panel in a sheet', function (hooks) {
    setupRenderingTest(hooks);
    setupIntl(hooks, 'en-us');

    hooks.beforeEach(function () {
        this.posts = [];
        const test = this;

        this.owner.register(
            'service:fetch',
            class extends Service {
                get(path) {
                    const kind = path.split('/').pop();
                    return Promise.resolve({
                        can_write: true,
                        quick_replies: ['Thanks'],
                        chat: { id: 'chat_1', messages: [{ id: `m_${kind}`, content: `Hello from ${kind}`, is_mine: false, read: true }] },
                    });
                }

                post(path, data) {
                    test.posts.push([path, data]);
                    return Promise.resolve({ message: { id: 'm_new', content: data.content, is_mine: true } });
                }
            }
        );
        this.owner.register(
            'service:abilities',
            class extends Service {
                can() {
                    return true;
                }

                cannot() {
                    return false;
                }
            }
        );

        this.order = { public_id: 'order_1', status: 'completed', tracking: 'TRU6068151382US', customer: { name: 'Mandy Lee' }, meta: { is_pickup: true } };
        this.close = () => this.set('closed', true);
        this.panel = this.owner.lookup('service:storefront-order-actions').panel;
    });

    hooks.afterEach(function () {
        shellState.reset();
    });

    const renderSheet = () =>
        render(hbs`
            <div style="position: fixed; inset: 0;">
                <Sheet @title="Order" @onClose={{this.close}}>
                    <:header><Storefront::Order::PanelHeader @resource={{this.order}} @onPressCancel={{this.close}} /></:header>
                    <:body><Storefront::Order::PanelChatDrawer @order={{this.order}} /></:body>
                </Sheet>
            </div>
        `);

    test('a sheet has one close button, its own; the classic overlay has the header’s', async function (assert) {
        shellState.explicitLayout = 'canvas';
        await renderSheet();
        assert.dom('.fb-sheet-close').exists({ count: 1 });
        assert.dom('[data-test-order-panel-close]').doesNotExist();
        assert.dom('[data-sheet-title]').hasText('TRU6068151382US', 'names the parked sheet');

        shellState.explicitLayout = 'classic';
        await render(hbs`<Storefront::Order::PanelHeader @resource={{this.order}} @onPressCancel={{this.close}} />`);
        await click('[data-test-order-panel-close] button, button[data-test-order-panel-close]');
        assert.true(this.closed);
    });

    test('messages open in a fly-out of the sheet, switch threads, send and close', async function (assert) {
        shellState.explicitLayout = 'canvas';
        await renderSheet();
        assert.dom('[data-test-order-chat-drawer]', document.body).doesNotExist();

        this.panel.openChat('customer');
        await settled();
        assert.dom('.fb-flyout [data-test-chat-message]', document.body).hasText('Hello from customer');
        assert.dom('.sfop-drawer', document.body).doesNotExist('not the classic drawer too');
        assert.dom('.fb-flyout-title', document.body).hasText('Messages');
        assert.notOk(find('.fb-sheet').querySelector('.fb-flyout'), 'outside the sheet, which clips');

        await click(onPage('[data-test-chat-tab="group"]'));
        assert.dom('[data-test-chat-message="m_group"]', document.body).includesText('Hello from group');

        await fillIn(onPage('[data-test-chat-input]'), 'On its way');
        assert.strictEqual(this.panel.chatDraft, 'On its way');
        await click(onPage('.sfop-drawer__compose button[type="submit"]'));
        assert.deepEqual(this.posts, [['orders/order_1/chat/group/messages', { content: 'On its way' }]]);
        assert.dom('[data-test-chat-message="m_new"]', document.body).hasText('On its way');

        await click(onPage('[data-test-sheet-flyout-close]'));
        assert.false(this.panel.chatOpen);
        assert.dom('.fb-flyout', document.body).doesNotExist();
    });

    test('beside the classic overlay messages stay in the drawer', async function (assert) {
        shellState.explicitLayout = 'classic';
        await render(hbs`<Storefront::Order::PanelChatDrawer @order={{this.order}} />`);

        this.panel.openChat('customer');
        await settled();
        assert.dom('.sfop-drawer [data-test-chat-tab]', document.body).exists({ count: 3 });
        assert.dom('.fb-flyout', document.body).doesNotExist();
    });
});
