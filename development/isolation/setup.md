# Hermes gateway Switchboard plugin

Requires Switchboard CORE_RELEASE_TAG or newer with gateway program support. Service ID `hermes-gateway` and all 15 operation paths are retained. The isolated worker describes the plugin. A separately approved Node program maintains the SQLite ledger, talks to the configured Hermes Agent API server and receives native SSE events. Clients continue to use POST JSON through `/proxy/<connection>/operations/<operationId>`.

## Administrator setup

**The external program has the server account’s full permissions and receives your gateway keys.** It can access files and networks beyond the listed profiles. Only approve a separately reviewed copy. Protect the program directory from changes and keep it outside the installed plugin and data directories.

1. From the reviewed repository checkout use Node 24 and run `node scripts/stage.js /absolute/new/program-directory`. Use a new directory. Compare the printed bundle hash with an independently reviewed build.
2. In Switchboard’s private host resource policy, add an entry under `bridges` for each owner. Use plugin `hermes`, name `gateway`, repository `tader/switchboard-plugin-hermes`, source `tader/switchboard-plugin-hermes/` for the root installation, the explicit owner ID in `user`, the absolute canonical directory in `directory`, the reviewed digest in `sha256`, `allowUnrestrictedProcess: true`, and `actions: ["read"]`. Include `gateway: {"allowProfileTokens":true,"profiles":[{"id":"default","baseUrl":"http://127.0.0.1:8642"}]}` with the actual approved endpoints. Use loopback HTTP only when the gateway runs on the same host. Other endpoints require HTTPS.
3. For changes, independently approve `write` in the host policy and the optional changes permission during installation. A connection owner must also opt in. Enabling this permits model execution and prompt answers. A read can resume a local event collector.
4. Existing installations must keep their original data and complete the stopped-instance migration before any new gateway calls. Follow [the offline migration procedure](development/isolation/migration.md). Avoid creating a replacement connection for existing actions.

## Connection configuration

Choose the approved profiles, confirm that the external program may receive the keys, and select whether to allow changes. After an offline migration, reconnect the original connection and leave the key field blank to retain the original keys under the same approved program and policy. A new program or policy requires a fresh review and key entry.
