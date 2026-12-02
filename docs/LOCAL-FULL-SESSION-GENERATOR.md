# Local Full WhatsApp Session Generator

The public Silva Nexus generator emits legacy Silva~ values containing only creds.json. Those values do not include the matching Signal key files required by Baileys to decrypt incoming messages.

MUSHII includes a local generator so a full authentication bundle can be created on the same Termux device that runs MUSHII.

## Use

1. Stop MUSHII with Ctrl+C. Do not delete or rename the existing session/ folder.
2. From the MUSHII project directory, run: node scripts/generate-full-session.js
3. Enter the WhatsApp number with its country code when prompted.
4. Enter the displayed pairing code in WhatsApp under Linked Devices → Link a Device → Link with phone number.
5. After WhatsApp connects, the script saves a protected mushii-full-session-*.txt file containing the complete SilvaFull~ bundle.
6. Type APPLY at the prompt to update config.env. The script first creates a protected config.env.backup-full-* copy and sets SESSION_RESTORE_FULL=true.
7. Start MUSHII with npm start.

On the first start, MUSHII imports the full bundle and preserves the previous session/ folder as session.backup-*. A private import marker prevents the bundle from being re-imported on every later restart, so the live Signal keys can continue changing normally.

## Safety

- The existing session/ directory is never deleted by this generator.
- A separate session-generator-auth-* directory is created for the new linked device and retained as a local recovery copy.
- The exported bundle and config backups contain WhatsApp login credentials and encryption keys. Keep them private; never paste them into chats, issues, logs, or public repositories.
- Do not run MUSHII and the generator simultaneously while creating the new link.
- If pairing fails, the script does not apply a session to config.env.
