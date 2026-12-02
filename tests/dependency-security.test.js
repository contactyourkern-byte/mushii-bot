'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const packageJson = require('../package.json');
const packageLock = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package-lock.json'), 'utf8'));

test('MUSHII uses the official pinned WhiskeySockets Baileys package only', () => {
    assert.equal(packageJson.dependencies['@whiskeysockets/baileys'], '6.7.24');
    assert.equal(Object.hasOwn(packageJson.dependencies, 'gifted-baileys'), false);
    assert.equal(Object.hasOwn(packageJson.overrides || {}, '@whiskeysockets/baileys'), false);
    assert.equal(packageLock.packages['node_modules/@whiskeysockets/baileys']?.version, '6.7.24');
    assert.equal(Object.hasOwn(packageLock.packages, 'node_modules/gifted-baileys'), false);
});
