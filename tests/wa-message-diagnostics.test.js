'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { installRawMessageProbe } = require('../lib/wa-message-diagnostics');

test('WhatsApp receive probe counts raw nodes and upserts without exposing private data', () => {
    const ws = new EventEmitter();
    const ev = new EventEmitter();
    const logs = [];
    const probe = installRawMessageProbe({ ws, ev }, (...args) => logs.push(args));

    assert.ok(probe);
    for (let i = 0; i < 6; i++) {
        ws.emit('CB:message', {
            attrs: { from: 'private-contact@s.whatsapp.net', id: 'private-message-id', type: 'text' },
            content: [{ tag: 'enc', content: Buffer.from('secret-ciphertext') }]
        });
    }
    ev.emit('messages.upsert', {
        type: 'notify',
        messages: [{
            key: { remoteJid: 'private-contact@s.whatsapp.net', id: 'private-message-id', fromMe: false },
            message: { conversation: 'PRIVATE_MESSAGE_TEXT' }
        }]
    });

    assert.equal(probe.count, 6);
    assert.equal(probe.rawCount, 6);
    assert.equal(probe.upsertCount, 1);
    assert.equal(logs.length, 7);
    assert.ok(logs.some(([, message]) => message.includes('[WA RAW]') && message.includes('jidType=private')));
    assert.ok(logs.some(([, message]) => message.includes('[WA UPSERT]') && message.includes('decoded')));
    assert.ok(logs.every(([level]) => level === 'INFO'));
    for (const secret of [
        'private-contact',
        'private-message-id',
        'secret-ciphertext',
        'PRIVATE_MESSAGE_TEXT'
    ]) {
        assert.ok(logs.every(([, message]) => !message.includes(secret)));
    }

    probe.dispose();
    ws.emit('CB:message', {});
    ev.emit('messages.upsert', { type: 'notify', messages: [] });
    assert.equal(probe.count, 6);
    assert.equal(probe.upsertCount, 1);
});

test('WhatsApp receive probe works without an event emitter and declines unsupported sockets', () => {
    const ws = new EventEmitter();
    const probe = installRawMessageProbe({ ws }, () => {});
    assert.ok(probe);
    ws.emit('CB:message', {});
    assert.equal(probe.count, 1);
    probe.dispose();

    assert.equal(installRawMessageProbe({}, () => {}), null);
    assert.equal(installRawMessageProbe({ ws: {} }, () => {}), null);
    assert.equal(installRawMessageProbe({ ws: new EventEmitter() }, null), null);
});
