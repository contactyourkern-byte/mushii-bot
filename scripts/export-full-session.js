#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { createFullSessionId, decodeFullSessionId } = require('../lib/session-bundle');

function main() {
    const sessionDir = path.resolve(process.argv[2] || './session');
    const outputPath = path.resolve(process.argv[3] || './mushii-full-session.txt');

    if (fs.existsSync(outputPath)) {
        throw new Error('Output file already exists. Choose a new filename; existing exports are never overwritten.');
    }

    const sessionId = createFullSessionId(sessionDir);
    fs.writeFileSync(outputPath, sessionId + '\n', { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    try { fs.chmodSync(outputPath, 0o600); } catch { /* Respect platforms without POSIX mode support. */ }

    console.log('Full WhatsApp authentication bundle exported.');
    const summary = decodeFullSessionId(sessionId);
    console.log('Authentication files: ' + summary.fileCount + '; Signal pre-keys: ' + summary.preKeyCount + '.');
    console.log('Session ID length: ' + sessionId.length.toLocaleString('en-US') + ' characters.');
    console.log('Output: ' + outputPath);
    console.log('Keep this file private. It contains credentials and Signal encryption keys.');
}

try {
    main();
} catch (error) {
    console.error('Export failed: ' + error.message);
    process.exitCode = 1;
}
