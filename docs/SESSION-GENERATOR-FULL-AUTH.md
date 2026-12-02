# Complete Silva session export — required generator change

## Why this patch exists

The current Silva Nexus generator (SilvaTechB/silva-md-session-gen) uses
useMultiFileAuthState(sessionPath) for QR and pairing-code sessions. At
connection-open it saves and exports only state.creds as Silva~... . Its
cleanUp() function then recursively removes sessionPath, including the Signal
pre-key and session files.

The resulting legacy ID is therefore a credentials export, not a complete
multi-file Baileys authentication export. MUSHII now supports a separate
SilvaFull~... format that carries creds.json and the matching JSON key-store
files together.

## Patch the generator you control or deploy

Apply these changes to a fork of SilvaTechB/silva-md-session-gen.

### 1. Add the full-session exporter

Copy MUSHII's lib/session-bundle.js into the generator as
gift/session-bundle.js. It has no third-party dependencies and exports
createFullSessionId(sessionDir). Keep this helper in source control; do not
copy any live session folder or real key files into Git.

### 2. Update both session routes

In routes/qr.js and routes/pair.js, add:

~~~js
const { createFullSessionId } = require('../gift/session-bundle');
~~~

Find the current export block in each route:

~~~js
const credsJson = JSON.stringify(state.creds);
if (!credsJson || credsJson.length < 50) {
    // current invalid-credentials handling
}
const compressed = zlib.gzipSync(Buffer.from(credsJson)).toString('base64');
const sessionId = \`Silva~\${compressed}\`;
~~~

Replace it with:

~~~js
const sessionId = createFullSessionId(sessionPath);
~~~

Keep this call **before** cleanUp() runs. The helper validates the registered
credentials and requires at least one exported Signal pre-key file. It includes
all regular JSON files in that temporary auth folder, not just creds.json.

The routes already publish sessionId to their short-lived handoff token, and
the QR/pair pages already display and copy that returned value. Those handoff
and page flows can stay in place.

### 3. Keep WhatsApp delivery bounded

The full export may be longer than a normal chat message. Before sending it
through sock.sendMessage, use a size guard:

~~~js
if (uid) {
    if (sessionId.length <= 60000) {
        await sock.sendMessage(uid, { text: sessionId });
    } else {
        await sock.sendMessage(uid, {
            text: 'The full session bundle is ready. Copy it from the open secure generator page.'
        });
    }
}
~~~

The handoff page remains the reliable copy route when the bundle is too large
for a WhatsApp text message. Never log the session ID.

### 4. Remove the temporary group join

Both generator routes currently call sock.groupAcceptInvite(...) after
connection. Remove those calls for a private-chat/Status-focused MUSHII
workflow. Session generation does not require joining a support group.

## Import in MUSHII

Set the new SilvaFull~... value as SESSION_ID.

- On an empty session/ directory, MUSHII restores all files automatically.
- When session/ already contains files, first make a separate backup. Then
  set SESSION_RESTORE_FULL=true. MUSHII renames the existing folder to a
  timestamped session.backup-* directory before installing the bundle.
- Keep SESSION_RESTORE_FULL=false for normal restarts after the first import.

MUSHII refuses an invalid full bundle and will not silently connect with the
old session after a failed full-bundle restore.

## Existing legacy IDs

A previously issued Silva~... ID cannot be upgraded into a full bundle by
decompressing it: it contains only the credentials JSON. The missing private
pre-key material cannot be derived from the public credentials or regenerated
with the same values.

The current generator's cleanup removes the original temporary folder after
issuing the legacy ID. Recovery without a new WhatsApp link is possible only
if a separate backup or filesystem snapshot captured that original temporary
folder before cleanup. The generator source contains no persistent backup
mechanism for it.
