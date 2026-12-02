'use strict';

function installRawMessageProbe(sock, logMessage) {
    const ws = sock?.ws;
    if (!ws || typeof ws.on !== 'function' || typeof logMessage !== 'function') {
        return null;
    }

    let count = 0;
    const onRawMessage = () => {
        count += 1;
        // Keep diagnostics useful without flooding logs or exposing message contents.
        if (count <= 5) {
            logMessage('INFO', `[WA RAW] Incoming CB:message node received (#${count})`);
        }
    };

    ws.on('CB:message', onRawMessage);

    return {
        get count() {
            return count;
        },
        dispose() {
            if (typeof ws.off === 'function') ws.off('CB:message', onRawMessage);
            else if (typeof ws.removeListener === 'function') ws.removeListener('CB:message', onRawMessage);
        },
    };
}

module.exports = { installRawMessageProbe };
