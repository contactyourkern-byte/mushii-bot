'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const FULL_SESSION_PREFIX = 'SilvaFull~';
const BUNDLE_FORMAT = 'mushii-baileys-multifile-auth';
const BUNDLE_VERSION = 1;
const MAX_COMPRESSED_BYTES = 8 * 1024 * 1024;
const MAX_UNCOMPRESSED_BYTES = 16 * 1024 * 1024;
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const MAX_FILES = 2048;

function isSafeAuthFilename(name) {
    return typeof name === 'string'
        && name.length <= 240
        && name.endsWith('.json')
        && !name.includes('..')
        && !name.includes('/')
        && !name.includes('\\')
        && /^[A-Za-z0-9_@.-]+\.json$/.test(name);
}

function validateAuthFiles(files) {
    if (!files || typeof files !== 'object' || Array.isArray(files)) {
        throw new Error('Full session bundle is missing its files map.');
    }

    const entries = Object.entries(files);
    if (entries.length < 2 || entries.length > MAX_FILES) {
        throw new Error('Full session bundle has an invalid file count.');
    }

    const normalizedFiles = Object.create(null);
    let totalBytes = 0;

    for (const [name, content] of entries) {
        if (!isSafeAuthFilename(name)) {
            throw new Error('Full session bundle contains an unsafe filename.');
        }
        if (typeof content !== 'string') {
            throw new Error('Full session bundle contains a non-text authentication file.');
        }

        const bytes = Buffer.byteLength(content, 'utf8');
        if (bytes > MAX_FILE_BYTES) {
            throw new Error('A full session authentication file exceeds the size limit.');
        }
        totalBytes += bytes;
        if (totalBytes > MAX_UNCOMPRESSED_BYTES) {
            throw new Error('Full session bundle exceeds the uncompressed size limit.');
        }

        try {
            JSON.parse(content);
        } catch {
            throw new Error('Full session bundle contains invalid JSON.');
        }
        normalizedFiles[name] = content;
    }

    if (!Object.hasOwn(normalizedFiles, 'creds.json')) {
        throw new Error('Full session bundle is missing creds.json.');
    }

    let creds;
    try {
        creds = JSON.parse(normalizedFiles['creds.json']);
    } catch {
        throw new Error('Full session credentials are invalid JSON.');
    }

    const hasAccountIdentity = typeof creds?.me?.id === 'string'
        || typeof creds?.me?.lid === 'string';
    if (
        creds?.registered !== true
        || !hasAccountIdentity
        || !creds?.signedIdentityKey?.private
        || !creds?.signedIdentityKey?.public
        || !creds?.signedPreKey?.keyPair?.private
        || !creds?.signedPreKey?.keyPair?.public
        || !Number.isInteger(creds?.registrationId)
    ) {
        throw new Error('Full session credentials are incomplete or not registered.');
    }

    const preKeyCount = entries.filter(([name]) => /^pre-key-[A-Za-z0-9_.@-]+\.json$/.test(name)).length;
    if (preKeyCount < 1) {
        throw new Error('Full session bundle is missing the Signal pre-key files.');
    }

    return {
        files: normalizedFiles,
        fileCount: entries.length,
        preKeyCount,
        byteCount: totalBytes,
    };
}

function createFullSessionId(sessionDir) {
    const directory = path.resolve(sessionDir);
    if (!fs.existsSync(directory) || !fs.statSync(directory).isDirectory()) {
        throw new Error('The full authentication directory does not exist.');
    }

    const files = Object.create(null);
    const names = fs.readdirSync(directory);
    for (const name of names) {
        if (!name.endsWith('.json')) continue;
        if (!isSafeAuthFilename(name)) {
            throw new Error('The authentication directory contains an unsafe filename.');
        }

        const filePath = path.join(directory, name);
        const stat = fs.lstatSync(filePath);
        if (!stat.isFile() || stat.isSymbolicLink()) {
            throw new Error('The authentication directory contains a non-regular file.');
        }
        if (stat.size > MAX_FILE_BYTES) {
            throw new Error('An authentication file exceeds the session export size limit.');
        }
        files[name] = fs.readFileSync(filePath, 'utf8');
    }

    const validated = validateAuthFiles(files);
    const payload = {
        format: BUNDLE_FORMAT,
        version: BUNDLE_VERSION,
        exportedAt: new Date().toISOString(),
        files: validated.files,
    };
    const raw = Buffer.from(JSON.stringify(payload), 'utf8');
    if (raw.length > MAX_UNCOMPRESSED_BYTES) {
        throw new Error('Full session bundle exceeds the uncompressed size limit.');
    }

    const compressed = zlib.gzipSync(raw, { level: 9 });
    if (compressed.length > MAX_COMPRESSED_BYTES) {
        throw new Error('Full session bundle exceeds the compressed size limit.');
    }

    return FULL_SESSION_PREFIX + compressed.toString('base64');
}

function decodeFullSessionId(sessionId) {
    if (typeof sessionId !== 'string' || !sessionId.startsWith(FULL_SESSION_PREFIX)) {
        throw new Error('Expected a SilvaFull~ full authentication session ID.');
    }

    const encoded = sessionId.slice(FULL_SESSION_PREFIX.length).trim();
    if (!encoded || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
        throw new Error('Full session bundle encoding is invalid.');
    }

    const compressed = Buffer.from(encoded, 'base64');
    if (!compressed.length || compressed.length > MAX_COMPRESSED_BYTES) {
        throw new Error('Full session bundle compressed size is invalid.');
    }

    let raw;
    try {
        raw = zlib.gunzipSync(compressed, { maxOutputLength: MAX_UNCOMPRESSED_BYTES });
    } catch {
        throw new Error('Full session bundle could not be decompressed safely.');
    }

    let payload;
    try {
        payload = JSON.parse(raw.toString('utf8'));
    } catch {
        throw new Error('Full session bundle payload is invalid JSON.');
    }

    if (payload?.format !== BUNDLE_FORMAT || payload?.version !== BUNDLE_VERSION) {
        throw new Error('Unsupported full session bundle format or version.');
    }

    return validateAuthFiles(payload.files);
}

function restoreFullSessionFromId(sessionId, sessionDir, options = {}) {
    const replaceExisting = options.replaceExisting === true;
    const validated = decodeFullSessionId(sessionId);
    const destination = path.resolve(sessionDir);
    const parent = path.dirname(destination);
    fs.mkdirSync(parent, { recursive: true, mode: 0o700 });

    const destinationExists = fs.existsSync(destination);
    let hasExistingFiles = false;
    if (destinationExists) {
        const stat = fs.lstatSync(destination);
        if (stat.isSymbolicLink() || !stat.isDirectory()) {
            throw new Error('The session destination is not a safe directory.');
        }
        hasExistingFiles = fs.readdirSync(destination).length > 0;
        if (hasExistingFiles && !replaceExisting) {
            throw new Error('A session already exists. Set SESSION_RESTORE_FULL=true to preserve it as a backup and import the full bundle.');
        }
    }

    let staging = path.join(parent, `.${path.basename(destination)}.import-${process.pid}-${Date.now()}`);
    let suffix = 0;
    while (fs.existsSync(staging)) {
        suffix += 1;
        staging = path.join(parent, `.${path.basename(destination)}.import-${process.pid}-${Date.now()}-${suffix}`);
    }

    let backupDir = null;
    fs.mkdirSync(staging, { recursive: false, mode: 0o700 });
    try {
        for (const [name, content] of Object.entries(validated.files)) {
            fs.writeFileSync(path.join(staging, name), content, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
        }

        if (destinationExists && hasExistingFiles) {
            let backupCandidate = `${destination}.backup-${new Date().toISOString().replace(/[:.]/g, '-')}`;
            let backupSuffix = 0;
            while (fs.existsSync(backupCandidate)) {
                backupSuffix += 1;
                backupCandidate = `${destination}.backup-${Date.now()}-${backupSuffix}`;
            }
            fs.renameSync(destination, backupCandidate);
            backupDir = backupCandidate;
        } else if (destinationExists) {
            fs.rmdirSync(destination);
        }

        fs.renameSync(staging, destination);
        staging = null;
    } catch (error) {
        if (backupDir && !fs.existsSync(destination)) {
            try { fs.renameSync(backupDir, destination); } catch { /* Keep the backup in place for manual recovery. */ }
        }
        throw error;
    } finally {
        if (staging && fs.existsSync(staging)) {
            try { fs.rmSync(staging, { recursive: true, force: true }); } catch { /* Leave no partially imported auth state when possible. */ }
        }
    }

    return {
        fileCount: validated.fileCount,
        preKeyCount: validated.preKeyCount,
        byteCount: validated.byteCount,
        backupDir,
    };
}


// A full bundle is an installation seed, not a replacement for the live Signal
// store on every restart. Remember the exact bundle imported outside session/.
function restoreFullSessionOnce(sessionId, sessionDir, options = {}) {
    const destination = path.resolve(sessionDir);
    const markerPath = path.join(path.dirname(destination), '.mushii-full-session-import.json');
    const markerDigest = crypto.createHash('sha256').update(sessionId).digest('hex');
    const credsPath = path.join(destination, 'creds.json');

    if (fs.existsSync(markerPath) && fs.existsSync(credsPath)) {
        const markerStat = fs.lstatSync(markerPath);
        if (!markerStat.isFile() || markerStat.isSymbolicLink()) {
            throw new Error('The full-session import marker is not a safe regular file.');
        }

        const destinationStat = fs.lstatSync(destination);
        const credsStat = fs.lstatSync(credsPath);
        if (
            destinationStat.isDirectory()
            && !destinationStat.isSymbolicLink()
            && credsStat.isFile()
            && !credsStat.isSymbolicLink()
        ) {
            const localPreKeyCount = fs.readdirSync(destination)
                .filter(name => /^pre-key-[A-Za-z0-9_.@-]+\.json$/.test(name)).length;
            try {
                const marker = JSON.parse(fs.readFileSync(markerPath, 'utf8'));
                if (
                    marker?.format === 'mushii-full-session-import'
                    && marker?.version === 1
                    && marker?.bundleSha256 === markerDigest
                    && localPreKeyCount > 0
                ) {
                    return {
                        imported: false,
                        fileCount: marker.fileCount,
                        preKeyCount: marker.preKeyCount,
                        byteCount: marker.byteCount,
                        backupDir: null,
                        markerPath,
                    };
                }
            } catch {
                // A missing, stale, or malformed marker must never suppress a needed import.
            }
        }
    }

    const result = restoreFullSessionFromId(sessionId, destination, options);
    const marker = {
        format: 'mushii-full-session-import',
        version: 1,
        bundleSha256: markerDigest,
        fileCount: result.fileCount,
        preKeyCount: result.preKeyCount,
        byteCount: result.byteCount,
        importedAt: new Date().toISOString(),
    };
    const temporaryPath = markerPath + '.tmp-' + process.pid + '-' + Date.now();

    try {
        fs.writeFileSync(temporaryPath, JSON.stringify(marker), {
            encoding: 'utf8',
            mode: 0o600,
            flag: 'wx',
        });
        try { fs.chmodSync(temporaryPath, 0o600); } catch { /* Best effort on non-POSIX systems. */ }
        fs.renameSync(temporaryPath, markerPath);
        try { fs.chmodSync(markerPath, 0o600); } catch { /* Best effort on non-POSIX systems. */ }
    } catch (error) {
        try { fs.rmSync(temporaryPath, { force: true }); } catch { /* Keep the imported auth directory intact. */ }
        throw new Error('Full session was restored, but its import marker could not be saved: ' + error.message);
    }

    return { ...result, imported: true, markerPath };
}

module.exports = {
    FULL_SESSION_PREFIX,
    createFullSessionId,
    decodeFullSessionId,
    restoreFullSessionFromId,
    restoreFullSessionOnce,
};
