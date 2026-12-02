#!/usr/bin/env node
'use strict';

// Local pairing-code generator. Unlike legacy Silva~ exports, this preserves
// every Baileys multi-file auth JSON file, including the matching Signal keys.

const fs = require('fs');
const path = require('path');
const readline = require('readline/promises');
const pino = require('pino');
const {
    default: makeWASocket,
    useMultiFileAuthState,
    makeCacheableSignalKeyStore,
    Browsers,
    fetchLatestBaileysVersion,
    DisconnectReason,
} = require('@whiskeysockets/baileys');
const {
    createFullSessionId,
    decodeFullSessionId,
} = require('../lib/session-bundle');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const CONFIG_PATH = path.join(PROJECT_ROOT, 'config.env');
const AUTH_TIMEOUT_MS = 5 * 60 * 1000;

function fileStamp() {
    return new Date().toISOString().replace(/[-:.]/g, '').replace('T', '-').replace('Z', '');
}

function writePrivateFile(filePath, contents) {
    fs.writeFileSync(filePath, contents, {
        encoding: 'utf8',
        mode: 0o600,
        flag: 'wx',
    });
    try { fs.chmodSync(filePath, 0o600); } catch { /* Best effort on non-POSIX filesystems. */ }
}

function updateConfigEnv(configPath, sessionId) {
    decodeFullSessionId(sessionId);

    const stat = fs.lstatSync(configPath);
    if (!stat.isFile() || stat.isSymbolicLink()) {
        throw new Error('config.env must be a regular file, not a symlink.');
    }

    const backupPath = configPath + '.backup-full-' + fileStamp();
    fs.copyFileSync(configPath, backupPath, fs.constants.COPYFILE_EXCL);
    try { fs.chmodSync(backupPath, 0o600); } catch { /* Best effort on non-POSIX filesystems. */ }

    const values = {
        SESSION_ID: sessionId,
        SESSION_RESTORE_FULL: 'true',
    };
    let lines = fs.readFileSync(configPath, 'utf8').split(/\r?\n/);

    for (const [key, value] of Object.entries(values)) {
        const expression = new RegExp('^\\s*(?:export\\s+)?' + key + '\\s*=');
        let replaced = false;
        const next = [];
        for (const line of lines) {
            if (expression.test(line)) {
                if (!replaced) {
                    next.push(key + '=' + value);
                    replaced = true;
                }
            } else {
                next.push(line);
            }
        }
        if (!replaced) next.push(key + '=' + value);
        lines = next;
    }

    const temporaryPath = configPath + '.tmp-' + process.pid;
    try {
        writePrivateFile(temporaryPath, lines.join('\n').replace(/\n*$/, '') + '\n');
        fs.renameSync(temporaryPath, configPath);
        try { fs.chmodSync(configPath, 0o600); } catch { /* Best effort on non-POSIX filesystems. */ }
    } catch (error) {
        try { fs.rmSync(temporaryPath, { force: true }); } catch { /* Keep the original config and backup. */ }
        throw error;
    }

    return backupPath;
}

function createAuthDirectory() {
    const baseName = 'session-generator-auth-' + fileStamp() + '-' + process.pid;
    const directory = path.join(PROJECT_ROOT, baseName);
    fs.mkdirSync(directory, { recursive: false, mode: 0o700 });
    try { fs.chmodSync(directory, 0o700); } catch { /* Best effort on non-POSIX filesystems. */ }
    return directory;
}

function waitForAuthenticatedConnection(sock, authDir, saveCreds, saveState, rl) {
    return new Promise((resolve, reject) => {
        let completed = false;
        const timeout = setTimeout(() => {
            if (completed) return;
            completed = true;
            reject(new Error('Timed out waiting for WhatsApp to finish linking. The partial auth folder was kept for inspection.'));
        }, AUTH_TIMEOUT_MS);
        if (typeof timeout.unref === 'function') timeout.unref();

        const fail = error => {
            if (completed) return;
            completed = true;
            clearTimeout(timeout);
            reject(error);
        };

        sock.ev.on('connection.update', update => {
            if (update.connection === 'close' && !completed) {
                const statusCode = update.lastDisconnect?.error?.output?.statusCode;
                if (statusCode === DisconnectReason.loggedOut || statusCode === 401) {
                    fail(new Error('WhatsApp closed the pairing connection before authentication completed. No session was applied.'));
                }
            }

            if (update.connection !== 'open' || completed) return;
            completed = true;
            clearTimeout(timeout);

            (async () => {
                await saveState.queue;
                if (saveState.error) throw saveState.error;
                await saveCreds();
                await new Promise(resolveDelay => setTimeout(resolveDelay, 1200));

                // Baileys writes Signal key-store updates to authDir as they occur.
                // Tighten permissions before packaging the entire directory.
                for (const name of fs.readdirSync(authDir)) {
                    const filePath = path.join(authDir, name);
                    const entry = fs.lstatSync(filePath);
                    if (entry.isFile() && !entry.isSymbolicLink() && name.endsWith('.json')) {
                        try { fs.chmodSync(filePath, 0o600); } catch { /* Best effort. */ }
                    }
                }
                const sessionId = createFullSessionId(authDir);
                const summary = decodeFullSessionId(sessionId);
                const outputPath = path.join(PROJECT_ROOT, 'mushii-full-session-' + fileStamp() + '.txt');
                writePrivateFile(outputPath, sessionId + '\n');

                console.log('\n[SESSION] Full authentication bundle created.');
                console.log('[SESSION] Auth files: ' + summary.fileCount + '; Signal pre-keys: ' + summary.preKeyCount + '.');
                console.log('[SESSION] Session ID length: ' + sessionId.length.toLocaleString('en-US') + ' characters.');
                console.log('[SESSION] Private export file: ' + outputPath);
                console.log('[SESSION] Auth source folder kept safely at: ' + authDir);

                if (fs.existsSync(CONFIG_PATH)) {
                    const answer = await rl.question('\nApply this full session to MUSHII config.env and preserve the current session as a backup? Type APPLY to continue: ');
                    if (answer.trim() === 'APPLY') {
                        const backupPath = updateConfigEnv(CONFIG_PATH, sessionId);
                        console.log('[CONFIG] config.env updated with the full session.');
                        console.log('[CONFIG] Previous config saved privately at: ' + backupPath);
                        console.log('[CONFIG] SESSION_RESTORE_FULL=true; MUSHII will back up the current session folder during first import.');
                    } else {
                        console.log('[CONFIG] Not applied. Your current MUSHII config and session remain unchanged.');
                    }
                } else {
                    console.log('[CONFIG] config.env was not found; the bundle was exported but not applied.');
                }

                resolve({ outputPath, authDir, fileCount: summary.fileCount, preKeyCount: summary.preKeyCount });
            })().catch(reject);
        });
    });
}

async function main() {
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
        throw new Error('Run this script directly in an interactive Termux terminal.');
    }

    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    let sock;

    try {
        console.log('MUSHII — Local Full WhatsApp Session Generator');
        console.log('This creates a new linked device and exports all credentials plus Signal keys.');
        console.log('It does not delete or overwrite your existing session folder.\n');

        const enteredNumber = await rl.question('WhatsApp number with country code (digits only): ');
        const phoneNumber = enteredNumber.replace(/\D/g, '');
        if (phoneNumber.length < 8 || phoneNumber.length > 15) {
            throw new Error('Phone number must include the country code and contain 8–15 digits.');
        }

        const authDir = createAuthDirectory();
        const { state, saveCreds } = await useMultiFileAuthState(authDir);
        if (state.creds.registered) {
            throw new Error('The new authentication directory is already registered; refusing to reuse it.');
        }

        const { version } = await fetchLatestBaileysVersion();
        console.log('[WA] Using WhatsApp Web version ' + version.join('.'));

        const logger = pino({ level: 'silent' });
        sock = makeWASocket({
            version,
            auth: {
                creds: state.creds,
                keys: makeCacheableSignalKeyStore(state.keys, logger),
            },
            logger,
            browser: Browsers.macOS('Safari'),
            syncFullHistory: false,
            generateHighQualityLinkPreview: false,
            getMessage: async () => undefined,
            markOnlineOnConnect: false,
            connectTimeoutMs: 60000,
            keepAliveIntervalMs: 25000,
            retryRequestDelayMs: 2000,
        });

        const saveState = { error: null, queue: Promise.resolve() };
        sock.ev.on('creds.update', () => {
            saveState.queue = saveState.queue.then(() => saveCreds()).catch(error => {
                saveState.error = error;
            });
        });

        const authenticated = waitForAuthenticatedConnection(
            sock,
            authDir,
            saveCreds,
            saveState,
            rl
        );

        await new Promise(resolveDelay => setTimeout(resolveDelay, 1500));
        const pairingCode = await sock.requestPairingCode(phoneNumber);
        console.log('\n[PAIRING CODE] ' + pairingCode);
        console.log('On WhatsApp: Linked Devices → Link a Device → Link with phone number.');
        console.log('Enter the code above on your phone. Do not send it to anyone.\n');

        await authenticated;
        console.log('\n[READY] Full session export completed.');
    } finally {
        rl.close();
        if (sock?.ws) {
            try { await sock.ws.close(); } catch { /* Socket may already be closed. */ }
        }
    }
}

main().catch(error => {
    console.error('\n[GENERATOR ERROR] ' + error.message);
    process.exitCode = 1;
});
