'use strict';

function jidType(jid) {
    if (typeof jid !== 'string') return 'unknown';
    if (jid === 'status@broadcast') return 'status';
    if (jid.endsWith('@s.whatsapp.net')) return 'private';
    if (jid.endsWith('@lid')) return 'lid';
    if (jid.endsWith('@g.us')) return 'group';
    if (jid.endsWith('@newsletter')) return 'newsletter';
    if (jid.endsWith('@broadcast')) return 'broadcast';
    return 'other';
}

function safeType(value) {
    return typeof value === 'string' && /^[a-z0-9_-]{1,20}$/i.test(value)
        ? value
        : 'unknown';
}

function installRawMessageProbe(sock, logMessage) {
    const ws = sock?.ws;
    if (!ws || typeof ws.on !== 'function' || typeof logMessage !== 'function') {
        return null;
    }

    const ev = sock?.ev;
    let rawCount = 0;
    let upsertCount = 0;

    const onRawMessage = node => {
        rawCount += 1;
        // Log enough events to catch the first real test message after startup.
        // Never log JIDs, message IDs, encrypted payloads, or message contents.
        if (rawCount <= 30 || rawCount % 100 === 0) {
            const attrs = node?.attrs || {};
            const hasEncryptedChild = Array.isArray(node?.content)
                && node.content.some(child => child?.tag === 'enc');
            logMessage(
                'INFO',
                `[WA RAW] CB:message #${rawCount} jidType=${jidType(attrs.from)} nodeType=${safeType(attrs.type)} encrypted=${hasEncryptedChild ? 'yes' : 'unknown'}`
            );
        }
    };

    const onMessagesUpsert = event => {
        upsertCount += 1;
        if (upsertCount <= 30 || upsertCount % 100 === 0) {
            const messages = Array.isArray(event?.messages) ? event.messages : [];
            const summary = messages.slice(0, 8).map(message => {
                const direction = message?.key?.fromMe ? 'from-me' : 'inbound';
                const content = message?.message ? 'decoded' : 'empty';
                const stub = message?.messageStubType !== undefined ? ':stub' : '';
                return `${jidType(message?.key?.remoteJid)}:${direction}:${content}${stub}`;
            }).join(',');
            logMessage(
                'INFO',
                `[WA UPSERT] #${upsertCount} type=${safeType(event?.type)} count=${messages.length} items=[${summary || 'none'}]`
            );
        }
    };

    ws.on('CB:message', onRawMessage);
    if (ev && typeof ev.on === 'function') {
        ev.on('messages.upsert', onMessagesUpsert);
    }

    return {
        get count() {
            return rawCount;
        },
        get rawCount() {
            return rawCount;
        },
        get upsertCount() {
            return upsertCount;
        },
        dispose() {
            if (typeof ws.off === 'function') ws.off('CB:message', onRawMessage);
            else if (typeof ws.removeListener === 'function') ws.removeListener('CB:message', onRawMessage);
            if (ev && typeof ev.off === 'function') ev.off('messages.upsert', onMessagesUpsert);
            else if (ev && typeof ev.removeListener === 'function') ev.removeListener('messages.upsert', onMessagesUpsert);
        },
    };
}

module.exports = { installRawMessageProbe };
