# Hermes gateway Switchboard plugin

Requires Switchboard v0.29.0 or newer with gateway program support. Service ID `hermes-gateway` and all 15 operation paths are retained. The isolated worker describes the plugin. A separately approved Node program maintains the SQLite ledger, talks to the configured Hermes Agent API server and receives native SSE events. Clients continue to use POST JSON through `/proxy/<connection>/operations/<operationId>`.

## Administrator setup

**The external program has the server account’s full permissions and receives your gateway keys.** It can access files and networks beyond the listed profiles. Only approve a separately reviewed copy. Protect the program directory from changes and keep it outside the installed plugin and data directories.

1. From the reviewed repository checkout use Node 24 and run `node scripts/stage.js /absolute/new/program-directory`. Use a new directory. Compare the printed bundle hash with an independently reviewed build.
2. In Switchboard’s private host resource policy, add an entry under `bridges` for each owner. Use plugin `hermes`, name `gateway`, repository `tader/switchboard-plugin-hermes`, source `tader/switchboard-plugin-hermes/` for the root installation, the explicit owner ID in `user`, the absolute canonical directory in `directory`, the reviewed digest in `sha256`, `allowUnrestrictedProcess: true`, and `actions: ["read"]`. Include `gateway: {"allowProfileTokens":true,"profiles":[{"id":"default","baseUrl":"http://127.0.0.1:8642"}]}` with the actual approved endpoints. Use loopback HTTP only when the gateway runs on the same host. Other endpoints require HTTPS.
3. For changes, independently approve `write` in the host policy and the optional changes permission during installation. A connection owner must also opt in. Enabling this permits model execution and prompt answers. A read can resume a local event collector.
4. Existing installations must keep their original data and complete the stopped-instance migration before any new gateway calls. Follow [the offline migration procedure](development/isolation/migration.md). Avoid creating a replacement connection for existing actions.

## Connection configuration

Choose the approved profiles, confirm that the external program may receive the keys, and select whether to allow changes. After an offline migration, reconnect the original connection and leave the key field blank to retain the original keys under the same approved program and policy. A new program or policy requires a fresh review and key entry.

`profiles` is a nonsecret JSON list of authorized native endpoints:

```json
[{"id":"default","baseUrl":"http://127.0.0.1:8642"}]
```

The default example is not an assertion about profiles on an installation. Named profiles are supported when actually authorized/served: their configured native base URL must include `/p/<id>`. Discovery probes only configured endpoints, verifies the native capability object and returns availability. It neither guesses names nor advertises configured-but-unreachable profiles as available. It explicitly reports `exhaustive:false`: native Hermes has no verified public exhaustive profile-list API. Administrators must supply the real authorized candidate inventory. An unprefixed endpoint may represent default only. Non-loopback URLs require HTTPS, and URLs cannot contain credentials, query strings or arbitrary paths.

`tokens` is a **secret** JSON object mapping each configured profile ID to that profile's gateway-only `API_SERVER_KEY`. Values are entered through Switchboard's secret field; never place keys in source, examples, operation arguments, command lines or model-provider credentials. Switchboard stores the keys encrypted and shares them with the approved gateway program. The isolated worker has no access to the keys. Use 1–16 distinct profiles and keys of 16–4096 visible ASCII characters each.

Receipts/events are scoped by connection ID, profile, canonical configured endpoint and a hash of the gateway principal credential. Changing endpoint/key starts a new isolated namespace: reconcile outstanding actions under the old identity before changing credentials. Credentials are not persisted in the plugin database. Key rotation is not assumed to prove continuity of account identity.

## Actual custom operations

Every operation except `hermes.profiles.list` takes `profile`. Unknown arguments are rejected. Native identifiers are retained; path identifiers reject path traversal/separators. Operation keys remain exact visible ASCII, 1–255 characters, including `/` and `:`.

| Operation ID | Additional input / behavior |
| --- | --- |
| `hermes.profiles.list` | No arguments. Live native capability verification of configured authorized inventory. |
| `hermes.capabilities.get` | Native `/v1/capabilities` response. |
| `hermes.sessions.list` | `limit?` (max 200), `offset?`; no title lookup/resurrection. |
| `hermes.session.get` | `sessionId`. Native session response. |
| `hermes.session.history` | `sessionId`, `limit?` (max 500), `offset?`, `order?` (`latest`/`oldest`). Native message/tool IDs and compression-tip session ID preserved. |
| `hermes.session.create` | `operationId`, `title?`. Derives one stable native session ID from namespace/action, sends `POST /api/sessions` once. Returns its remote session ID and durable receipt. |
| `hermes.run.create` | `operationId`, `sessionId`, `input`. Input accepts text or bounded text/image content blocks with inline PNG, JPEG or WebP images. Uses **exact `operationId` as `Idempotency-Key`**, requires live durable native idempotency, returns a native run ID and starts event observation. No model/provider override. |
| `hermes.run.status` | `runId`. Fresh native status; eligible event observation may resume. |
| `hermes.run.stop` | `operationId`, `runId`. One stop request; acceptance does not imply settlement. |
| `hermes.run.events` | `runId`, `afterSeq?` (default -1), `limit?` (1–100), `snapshotRevision?`. Durable finite JSON event page; can resume read-only observation. |
| `hermes.run.approval` | `operationId`, `runId`, `requestId`, `choice` (`once`/`deny`), `executionGeneration` for authority mode. No implicit session-wide/always approval. |
| `hermes.run.clarify` | `operationId`, `runId`, `requestId`, `executionGeneration`, `answer`. Requires actual authority capability evidence and an exact current pending clarify prompt. |
| `hermes.action.get` | `operationId`. Stored receipt only, no upstream action. |
| `hermes.retention.status` | Local scoped snapshot/receipt/uncertainty counters and disk usage; no gateway request. |
| `hermes.run.retire` | `runId`. Idempotently retire only a settled terminal snapshot in this scope; preserve action receipts and uncertain/pending work. |

Image blocks are limited to 4 MiB decoded in total. Peer connections have a smaller 2 MiB message limit, including base64 and the request envelope; callers must size images accordingly.

Authority support is established from native `run_unknown_resolution:true` plus fresh run status containing `pending_controls` and integer `execution_generation`. This is necessary because the inspected native capability table does not advertise a dedicated clarify flag/endpoint. Native clarification still uses the real `/v1/runs/{id}/clarify` route and strict `{request_id,execution_generation,answer}` body. Without that evidence clarification is rejected; no fallback through chat send. Authority approvals use the strict generation body; legacy approvals use exact `{request_id,choice}` after checking fresh pending status.

## Durable writes and uncertain outcomes

SQLite reserves the action identity and immutable request fingerprint **before** an upstream POST. Reusing an identity for different input fails. Accepted/rejected/uncertain receipts replay locally, including after restart. A reservation left by a crash is treated as uncertain. Session IDs are derived before sending; run keys are forwarded unchanged. Creates/answers are **never automatically resubmitted**, even if upstream idempotency exists. A different operation ID also cannot repeat an accepted/uncertain answer for the same native prompt/generation; the prompt claim is atomic. Definitively rejected actions require an explicit new operation ID if a later deliberate retry is appropriate.

For an ambiguous session create, `action.get` returns the reserved session ID; `session.get` can inspect existence. The plugin does not treat mere existence as proof of ownership/acceptance and does not POST again. For a lost run-create reply with no run ID, native API has no inspected GET-by-idempotency-key recovery route: the uncertain receipt stays unresolved for operator reconciliation. No hidden retry operation is supplied. Lost answers similarly remain uncertain and may be reconciled with fresh native run/prompt state without resending.

## Event page contract

The gateway stream's numeric SSE `id` must match payload `seq` and its `run_id` must match the scoped run. The plugin preserves native event names and bodies (with known credentials/credential fields redacted), sorts by sequence, deduplicates exact repeats and pauses on conflicting sequence reuse. Text/tool/question events are not flattened or renamed. A tool ID may repeat across occurrences; use `(runId,seq)` as occurrence identity.

Pages contain `events`, `nextSeq`, `hasMore`, `snapshotRevision`, `highSeq`, `droppedThrough`, `gaps`, `coverage`, `state`, `error`, `observing`, `upstreamStatus` and terminal-observation metadata. `coverage.scope` is `retained_observed_sequences`: `complete` means no detected hole in that requested retained range, **not** a guarantee that all historical upstream activity is available. `terminalEventObserved:false` means terminal status was recovered without its terminal stream event.

Persist incoming events and page cursor atomically. Keep draining while `hasMore`. If a late out-of-order event repairs an already-passed sequence, the page sets `resyncRequired:true` and `rewindAfterSeq`; refetch from that cursor, deduplicate native sequences and acknowledge the new `snapshotRevision`. Missing/evicted ranges require native status/history reconciliation; a page cursor must not imply a hole was recovered. An ahead-of-snapshot cursor/revision fails explicitly.

The collector reconnects with native `Last-Event-ID` using the last committed high sequence. It has a 90-second stream window, read-only status checks and bounded exponential backoff; five consecutive failures pause it. Auth errors, missing replay, malformed/conflicting events and oversized events pause immediately where classified. Explicit later status/event reads can restart eligible observation; no collector retry starts a run or answers a prompt. Restart never starts a background gateway call using persisted credentials: the next authorized read rehydrates a connection and resumes its known run. Therefore host downtime can exceed native upstream replay retention; gaps cannot be reconstructed by this plugin.

Cached events remain readable during upstream outage with explicit error/status metadata. After native terminal status, retained SSE is drained when necessary rather than skipping terminal-run backfill. Switchboard stops the gateway program on connection, credential or access changes. This may interrupt other collectors. Read the event page again to resume.

## Bounds and lifecycle

The hot snapshot capacity is **64 run slots** including ambiguous admissions, **not 64 lifetime turns**. On capacity pressure, the admission transaction retires its scope's oldest eligible settled terminal snapshot. Active collectors, nonterminal/pending/unknown work and uncertain controls/admissions are protected. If all slots are protected or owned by another scope, fresh admission fails before native POST. `hermes.run.retire` provides explicit scoped retirement; `hermes.retention.status` reports capacity and ledger usage. No operation deletes remote sessions or transcripts.

A retired snapshot becomes a permanent tombstone and releases its hot slot/event rows. Old action replay still returns the exact stored receipt without reallocation, gateway POST or collector restart. Event reads return an explicit retired/loss marker, never a silently empty complete transcript. See [RETENTION-SPEC.md](RETENTION-SPEC.md) for the additive retention contract.

Snapshot content remains bounded: **1,000 events / 512 KiB per hot run**, **100 events / 512 KiB per page**, 64 KiB per event, 128 KiB per receipt, 512 KiB per native JSON response and 256 KiB per SSE frame. FULL SQLite synchronization/transactions and private permissions remain. Event eviction and upstream truncation are explicit loss boundaries.

The safety ledger retains **all** immutable action receipts, prompt claims and compact retired tombstones. There is no action-count lifetime quota and the old 128 MiB total-file limit is removed on upgrade. This metadata necessarily grows with lifetime use; monitor `ledgerBytes`, back up the complete database and provision disk space. Filesystem/SQLite exhaustion fails closed; never delete the database or expire old action protection to recover capacity. Sustained normal chat reuses hot slots while preserving the ledger. More than 64 genuinely active/uncertain reservations still requires resolving that work or deliberately increasing provisioned capacity. A failure while recording a post-response receipt leaves the precommitted action uncertain. Event/receipt data is private plaintext local application data and should follow host storage/backup protections.

The gateway program starts on first authorized use. Removal of access or a program change stops its process. Read saved receipts and inspect remote state before retrying interrupted work.
