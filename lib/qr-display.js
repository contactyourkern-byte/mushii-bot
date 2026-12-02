'use strict';

function renderWhatsAppQr(qr, qrcodeTerminal, logMessage) {
    if (typeof qr !== 'string' || !qr.trim()) return false;

    if (!qrcodeTerminal || typeof qrcodeTerminal.generate !== 'function') {
        if (typeof logMessage === 'function') {
            logMessage('ERROR', 'WhatsApp QR renderer is unavailable.');
        }
        return false;
    }

    if (typeof logMessage === 'function') {
        logMessage('INFO', '📱 QR code ready — scan it in WhatsApp > Linked Devices > Link a device.');
    }

    // The QR payload is rendered for scanning but is never written to application logs.
    qrcodeTerminal.generate(qr, { small: true });
    return true;
}

module.exports = { renderWhatsAppQr };
