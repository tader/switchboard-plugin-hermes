# Gateway migration

## Release gate

The legacy manifest remains active until a stable host supports `program.bridge.gateway`. Use a clean, reviewed core checkout at the released tag with matching Node 24 dependencies. In a clean plugin branch run `node scripts/activate.js CORE_CHECKOUT vX.Y.Z FULL_CORE_COMMIT` with the independently verified release commit. The script checks tag, commit, version, working trees and offline integration before updating the manifest, static OpenAPI, user documentation, Release Please configuration and CI. It does not publish. Run `npm run check` and `HERMES_TEST_CORE=CORE_CHECKOUT npm test` before reviewing the activation diff. Keep the two original-core checks for the legacy loader separately.

## Offline upgrade

Back up the complete stopped instance including the database, secret key and plugin data. Do not remove or rename the existing database. Install the isolated package from the identical repository and folder, review permissions and provision the exact program and owner policy. Stop Switchboard again before conversion. Do not run external programs or make gateway calls until all existing connections have been reviewed.

Use a separately reviewed local policy JSON file containing `id` (hermes), `repo` (lowercase), `path` (empty for root), full `from` and `to` Git commits, the exact approved `permissions`, the legacy `profiles` array in its original order, and `gateway` with `method` (gateway), `service` (hermes-gateway), `digest` (isolated package digest) and `sha256` (independently reviewed program bundle digest). No secrets belong in this file. Use the same key configuration as the stopped instance and set SWITCHBOARD_DATA_DIR explicitly.

1. Run `node scripts/migrate.js CORE_CHECKOUT POLICY_FILE CONNECTION_ID` for one connection. It validates the original account and profiles, reviews the SQLite schema and integrity in read-only mode, and binds the entire file hash into the transition. Verify receipt, pending claim, admission, event and retired run counts against the backup. A changed or unavailable ledger blocks conversion. Review output is private.
2. Repeat that command with `--apply REVIEW_CODE`. Only the encrypted connection record changes. The original encrypted credentials and config remain available as recovery data. IDs, profile order, action fingerprints, principal scopes and SQLite records are preserved. No optional write permission is enabled. A connection with changed source, shared credentials, a peer binding or an existing policy requires separate review.
3. Restart after all conversions and have each owner reconnect the same connection. Keep its approved profiles, confirm key transfer explicitly and leave the key field blank to retain the keys. Verify existing receipts with `hermes.action.get` before enabling changes.

Never retry a reserved or uncertain action automatically. Never use a pre-action backup to replay a write. Reconcile native state before rollback. Changing a profile URL or key can make prior receipts inaccessible. An unreviewed deployment must remain stopped or keep the original version.
