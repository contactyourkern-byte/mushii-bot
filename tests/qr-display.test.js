'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { renderWhatsAppQr } = require('../lib/qr-display');

test('renders a WhatsApp pairing QR in the terminal without logging its secret payload', () => {
    const payload = 'private-whatsapp-pairing-payload';
    const generated = [];
    const logs = [];
    const renderer = {
        generate(value, options) {
            generated.push({ value, options });
        },
    };

    assert.equal(renderWhatsAppQr(payload, renderer, (...args) => logs.push(args)), true);
    assert.deepEqual(generated, [{ value: payload, options: { small: true } }]);
    assert.equal(logs.length, 1);
    assert.match(logs[0][1], /Linked Devices/);
    assert.ok(logs.every((entry) => !entry.join(' ').includes(payload)));
});

test('does not render or log an empty QR payload', () => {
    let generated = false;
    const logs = [];
    const renderer = { generate() { generated = true; } };

    assert.equal(renderWhatsAppQr('', renderer, (...args) => logs.push(args)), false);
    assert.equal(generated, false);
    assert.equal(logs.length, 0);
});

test('reports a missing QR renderer without exposing the pairing payload', () => {
    const payload = 'private-whatsapp-pairing-payload';
    const logs = [];

    assert.equal(renderWhatsAppQr(payload, null, (...args) => logs.push(args)), false);
    assert.equal(logs.length, 1);
    assert.equal(logs[0][0], 'ERROR');
    assert.ok(!logs[0].join(' ').includes(payload));
});
