'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
    createFullSessionId,
    decodeFullSessionId,
    restoreFullSessionFromId,
} = require('../lib/session-bundle');

function fixtureCreds() {
    return {
        registered: true,
        me: { id: '15550000000:2@s.whatsapp.net', lid: '123456789@lid' },
        registrationId: 1234,
        signedIdentityKey: {
            public: { type: 'Buffer', data: Array(32).fill(1) },
            private: { type: 'Buffer', data: Array(32).fill(2) },
        },
        signedPreKey: {
            keyId: 1,
            keyPair: {
                public: { type: 'Buffer', data: Array(32).fill(3) },
                private: { type: 'Buffer', data: Array(32).fill(4) },
            },
        },
        nextPreKeyId: 91,
        firstUnuploadedPreKeyId: 1,
    };
}

function makeAuthDirectory(parent, name = 'auth') {
    const directory = path.join(parent, name);
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(directory, 'creds.json'), JSON.stringify(fixtureCreds()), { mode: 0o600 });
    fs.writeFileSync(path.join(directory, 'pre-key-90.json'), JSON.stringify({
        keyPair: {
            public: { type: 'Buffer', data: Array(32).fill(5) },
            private: { type: 'Buffer', data: Array(32).fill(6) },
        },
    }), { mode: 0o600 });
    fs.writeFileSync(path.join(directory, 'session-15550000000.2.json'), JSON.stringify({ record: 'test-only' }), { mode: 0o600 });
    return directory;
}

function withTemp(t) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mushii-session-bundle-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    return directory;
}

test('exports and decodes a complete multi-file auth directory', t => {
    const root = withTemp(t);
    const authDir = makeAuthDirectory(root);
    const sessionId = createFullSessionId(authDir);

    assert.ok(sessionId.startsWith('SilvaFull~'));
    const decoded = decodeFullSessionId(sessionId);
    assert.equal(decoded.fileCount, 3);
    assert.equal(decoded.preKeyCount, 1);
    assert.ok(decoded.files['creds.json']);
    assert.ok(decoded.files['pre-key-90.json']);
    assert.ok(decoded.files['session-15550000000.2.json']);
});

test('restores all auth files into an empty session directory with restrictive permissions', t => {
    const root = withTemp(t);
    const authDir = makeAuthDirectory(root, 'source');
    const destination = path.join(root, 'session');
    fs.mkdirSync(destination, { mode: 0o700 });

    const result = restoreFullSessionFromId(createFullSessionId(authDir), destination);
    assert.equal(result.fileCount, 3);
    assert.equal(result.preKeyCount, 1);
    assert.equal(result.backupDir, null);
    assert.equal(fs.readdirSync(destination).length, 3);
    assert.deepEqual(
        JSON.parse(fs.readFileSync(path.join(destination, 'creds.json'), 'utf8')),
        fixtureCreds()
    );
    assert.equal(fs.statSync(path.join(destination, 'creds.json')).mode & 0o777, 0o600);
});

test('does not overwrite an existing session unless explicit replacement is enabled', t => {
    const root = withTemp(t);
    const authDir = makeAuthDirectory(root, 'source');
    const destination = makeAuthDirectory(root, 'destination');
    fs.writeFileSync(path.join(destination, 'keep-me.txt'), 'old session backup sentinel');

    const sessionId = createFullSessionId(authDir);
    assert.throws(
        () => restoreFullSessionFromId(sessionId, destination),
        /SESSION_RESTORE_FULL=true/
    );
    assert.equal(fs.readFileSync(path.join(destination, 'keep-me.txt'), 'utf8'), 'old session backup sentinel');

    const result = restoreFullSessionFromId(sessionId, destination, { replaceExisting: true });
    assert.ok(result.backupDir);
    assert.equal(fs.readFileSync(path.join(result.backupDir, 'keep-me.txt'), 'utf8'), 'old session backup sentinel');
    assert.equal(fs.readdirSync(destination).length, 3);
});

test('rejects a credentials-only legacy export because it has no Signal pre-key files', t => {
    const root = withTemp(t);
    const directory = path.join(root, 'auth');
    fs.mkdirSync(directory);
    fs.writeFileSync(path.join(directory, 'creds.json'), JSON.stringify(fixtureCreds()));
    fs.writeFileSync(path.join(directory, 'session-15550000000.2.json'), '{}');

    assert.throws(() => createFullSessionId(directory), /pre-key files/);
});

test('rejects invalid gzip, unsupported versions, unsafe paths and invalid auth contents', t => {
    assert.throws(() => decodeFullSessionId('SilvaFull~Zm9vYmFy'), /decompressed safely/);

    const root = withTemp(t);
    const authDir = makeAuthDirectory(root);
    const valid = createFullSessionId(authDir);
    const { gzipSync } = require('zlib');

    const invalidVersion = gzipSync(Buffer.from(JSON.stringify({
        format: 'mushii-baileys-multifile-auth',
        version: 99,
        files: {
            'creds.json': JSON.stringify(fixtureCreds()),
            'pre-key-1.json': '{}',
        },
    }))).toString('base64');
    assert.throws(() => decodeFullSessionId('SilvaFull~' + invalidVersion), /Unsupported/);

    const traversal = gzipSync(Buffer.from(JSON.stringify({
        format: 'mushii-baileys-multifile-auth',
        version: 1,
        files: {
            'creds.json': JSON.stringify(fixtureCreds()),
            'pre-key-1.json': '{}',
            '../outside.json': '{}',
        },
    }))).toString('base64');
    assert.throws(() => decodeFullSessionId('SilvaFull~' + traversal), /unsafe filename/);
});

