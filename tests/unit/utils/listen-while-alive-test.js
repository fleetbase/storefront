import { module, test } from 'qunit';
import EmberObject from '@ember/object';
import Evented from '@ember/object/evented';
import { destroy } from '@ember/destroyable';
import listenWhileAlive from '@fleetbase/storefront-engine/utils/listen-while-alive';

module('Unit | Utility | listen-while-alive', function () {
    test('the listener runs until its owner is destroyed', function (assert) {
        const emitter = EmberObject.extend(Evented).create();
        const owner = {};
        let calls = 0;

        listenWhileAlive(owner, emitter, 'order.broadcasted', () => calls++);
        emitter.trigger('order.broadcasted');
        destroy(owner);
        emitter.trigger('order.broadcasted');

        assert.strictEqual(calls, 1);
        assert.false(emitter.has('order.broadcasted'), 'no listener is left on the service');
    });
});
