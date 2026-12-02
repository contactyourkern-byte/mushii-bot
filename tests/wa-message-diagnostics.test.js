'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { installRawMessageProbe } = require('../lib/wa-message-diagnostics');

test('raw WhatsApp message probe reports incoming nodes without logging their contents', () => {
    const ws = new EventEmitter();
    const logs = [];
    const probe = installRawMessageProbe({ ws }, (...args) => logs.push(args));

    assert.ok(probe);
    for (let i = 0; i < 6; i++) {
        ws.emit('CB:message', { attrs: { from: 'private-contact', id: 'private-message-id' } });
    }

    assert.equal(probe.count, 6);
    assert.equal(logs.length, 5);
    assert.ok(logs.every(([level, message]) => level === 'INFO' && message.includes('[WA RAW]')));
    assert.ok(logs.every(([, message]) => !message.includes('private-contact')));
    assert.ok(logs.every(([, message]) => !message.includes('private-message-id')));

    probe.dispose();
    ws.emit('CB:message', {});
    assert.equal(probe.count, 6);
});

test('raw WhatsApp message probe safely declines unsupported sockets', () => {
    assert.equal(installRawMessageProbe({}, () => {}), null);
    assert.equal(installRawMessageProbe({ ws: {} }, () => {}), null);
    assert.equal(installRawMessageProbe({ ws: new EventEmitter() }, null), null);
});
