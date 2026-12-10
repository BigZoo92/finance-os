# Operations

## Daily posture

1. Confirm the cockpit loads in demo mode.
2. In admin mode inspect provider diagnostics and data quality before refreshing.
3. Run manual refresh/orchestration only when source freshness requires it; watch the operation status rather than repeatedly submitting.
4. Review stale/partial badges, the Advisor evidence window, and any P0/P1 actionable alert.
5. Keep decision journal and post-mortem entries factual; they are evidence for review, not execution instructions.

## Operational surfaces

- `/couts`: human cost view with fixed estimates, measured usage, provenance, currency, and incomplete-coverage states.
- `/sante`: provider health, data freshness, valuation coverage, unresolved assets, and recovery links without raw operational diagnostics.
- `/integrations`: provider lifecycle and the single UI owner for Powens, IBKR, and Binance synchronization.
- `/orchestration`: registered job status, global/manual runs, cancellation/recovery, recent results, valuation dry run, and confirmed Social/X maintenance actions.
- `/dashboard/providers/diagnostics`: admin-only read-only provider health snapshot.
- `/dashboard/data-quality`: local data-quality/readiness view; it does not trigger provider refresh.
- `/dashboard/advisor/manual-refresh-and-run`: guarded, locked orchestration with operation status.
- web `/healthz`, API `/health`, worker heartbeat, and internal service health checks.
- `infra/docker/ops-alerts`: 5xx probes, service health, heartbeat freshness, disk capacity (including the WAL archive volume) and, when `ALERTS_BACKUP_STATUS_FILE` is mounted, backup and restore-verification freshness (`backup_stale`, independent of the database).
- `/ops/production-health`: admin-only report of the AlphaFabric data plane (see [Production health](#production-health)); the worker evaluates the same checks hourly and routes critical ones to `#finance-system`.
- `/dashboard/execution/paper/status`: admin-only state of the paper execution boundary (see [Paper execution boundary](#paper-execution-boundary)).

Exact route prefixes are mounted by `apps/api/src/routes/dashboard/router.ts`; tests beside each route are the contract.

Demo renders deterministic fixtures for the Ops routes and exposes no mutation controls. Admin actions preserve server locks, cooldowns, quotas, read-only provider boundaries, and explicit confirmations. UI feedback is intentionally human and safe; request IDs and raw errors remain available only to authorized operational tooling and structured logs.

## Degraded provider

1. Check configuration presence without printing values.
2. Compare last success/failure, freshness, provider-specific status, and request ID.
3. Determine whether the failure is auth/reconnect, rate limit, transient network, invalid payload, or local persistence.
4. Preserve cached/local data with a degraded marker; do not disable unrelated providers.
5. Retry only through the supported admin/worker path and respect locks/cooldowns.
6. Confirm recovery generates a state-change resolution, not repeated interval noise.

For Powens reconnect, use the signed connect flow. For IBKR/Binance, rotate server environment credentials—never add or recover a browser/database credential workflow.

## Alert policy

- `critical -> P0`, `high -> P1`, `medium/low -> P2`.
- Score = impact (0-5) + confidence (0-3) + recency (0-2).
- Deduplicate by fingerprint, suppress during cooldown, and prefer state transitions.
- Digest order: priority, score, owner, next step; collapse informational tails.

Monitor changes require `node --test infra/docker/ops-alerts/monitor.test.mjs` and, for the production Go binary, the checks in [ops-alerts (Go)](../infra/docker/ops-alerts/go/README.md#gates). Its rollback to the Bun monitor is a two-variable switch ([Rollback](../infra/docker/ops-alerts/go/README.md#migration-the-next-release-deploys-it)).

## Incident triage

Use the request ID to follow web -> API -> worker/provider. Inspect structured logs without copying tokens, URLs with secrets, raw bodies, or resolved environment. Classify:

- P0: secret exposure, unauthorized access, data loss, execution path;
- P1: demo/admin breach, broken contract, persistent provider/data pipeline, failed production probe;
- P2: isolated presentation or maintenance defect.

If only Advisor/knowledge/quant is unavailable, keep deterministic cockpit features online. If persistence integrity is uncertain, stop writes for the affected ingestion path and preserve evidence before retrying.

## Useful checks

```text
pnpm env:check:prod
pnpm docker:check
node --test infra/docker/ops-alerts/monitor.test.mjs
pnpm check:secrets
pnpm ci:gate --list
pnpm smoke:api
pnpm smoke:prod
```

`pnpm ci:gate <id>` runs one named CI gate locally (`scripts/ci-gates.mjs`); the database gates need `TEST_DATABASE_URL`, `TEST_NEO4J_URL`, `TEST_NEO4J_PASSWORD` and, for the restore drill, `TEST_PG_CONTAINER`.

Release and rollback procedures are in [Deployment](deployment.md); provider boundaries are in [Integrations](integrations.md).

## Backup and verified restore

A backup is usable only after a restore has been verified; writing a dump proves nothing. `scripts/db-backup.ts` runs everything inside the PostgreSQL container (`docker exec`), so no password or client tools are needed on the host.

```text
bun scripts/db-backup.ts backup --container=<postgres container> --database=finance_os --user=finance_os --out=<directory outside the repository> --record
bun scripts/db-backup.ts verify --container=<postgres container> --user=finance_os --dump=<file>.dump --record
bun scripts/db-backup.ts drill --container=<postgres container> --user=finance_os --database-url=<URL of any database on that server> --out=<scratch directory>
bun scripts/db-backup.ts basebackup --container=<postgres container> --user=finance_os --out=<directory outside the repository> --retain=2
```

- `backup` writes `<db>-<UTC timestamp>.dump` (pg_dump custom format), its `.sha256` and a `.manifest.json` with the exact row count of every table read before and after the dump, the applied migrations and the number of append-only triggers. Files are owner-only, never overwritten, and refused inside the repository.
- `verify` restores into a scratch database on the same server, checks the checksum, the `pg_restore` exit code, every table's row count against the manifest range, the migrations, the append-only triggers, the decision journal's hash chain and every ledger transaction's content hash (`ledger_hashes`) recomputed from the restored rows, drops the scratch database and writes a `.verify-<timestamp>.json` report. It prints `RESTORE VERIFIED` and exits 0 only when every check passes.
- Both commands keep `backup-status.json` (latest backup, latest verification and its result) in the output directory for the ops-alerts monitor; with `--record` they also append the run to `ops_backup_run` in the source database (append-only, migration 0051), which production health reads (`backup_age`, `restore_verification_age`). A failed record is a warning: the backup itself stands.
- `drill` is the automated restore drill, run by CI against its own PostgreSQL on every pull request: it creates a disposable database, applies the migrations, writes a ledger, a three-episode decision chain and a graph journal, backs it up, verifies the restore (all the checks above), proves that a copy of the dump with one flipped byte is rejected, and drops everything. It prints `RESTORE DRILL PASSED` or exits 1.
- Verified locally on 2026-10-11 against the disposable test database: 133 tables, 44 migrations, 33 append-only triggers, 27 decision episodes recomputed with no problem; a copy with 4 corrupted bytes was rejected (checksum and `pg_restore` failures, exit 1) and its scratch database removed.
- Production cadence (to schedule on the host): a daily `backup` followed by `verify` on the same host, then an offsite copy of the dump, checksum and manifest. Dumps contain personal financial data: encrypt before any offsite copy (the architecture study recommends `age` with an offline private key) and keep the private key off the server.
- Not yet in place, and blocked without production access: running the procedure on the production database, the offsite target (including the WAL archive), and a restore drill on a separate host.
- Before any destructive migration or data retirement: run `backup` then `verify`, and keep the verified dump until the change is confirmed.

### Point-in-time recovery (WAL archive)

`docker-compose.prod.yml` runs PostgreSQL with `archive_mode=on`: every completed WAL segment is archived gzip-compressed as `<segment>.gz` to the separate `postgres_wal_archive` volume (`/var/lib/postgresql/wal-archive`, owned by `postgres` through the one-shot `postgres-wal-archive-init` service), at least every 5 minutes of activity (`archive_timeout=300`, so at most 5 minutes of committed writes are lost with the server). A segment closed early by that timeout is still 16 MB but mostly zeros, which is why the archive is compressed. The command writes to a temporary name then renames, never overwrites: re-archiving an existing segment succeeds only when its content is identical, anything else fails. Archiving that fails keeps the WAL in `pg_wal` (disk alert on `/mnt/postgres`) and is reported by production health (`wal_archiving`, from `pg_stat_archiver`).

A point-in-time restore needs a physical base backup taken while archiving runs, and the archived WAL since then:

1. Take base backups regularly (weekly, and before any risky change): `bun scripts/db-backup.ts basebackup --container=… --user=finance_os --out=… --retain=2` writes `base-<timestamp>.tar.gz` (`pg_basebackup`, tar, gzip, with the WAL needed for consistency) and its checksum, then verifies it (checksum, complete decompression, `backup_label`, `global/pg_control` and its first WAL segment present). Logical dumps cannot be replayed with WAL; keep both.
2. Retention is applied by the same command, only after that verification: it keeps the newest `--retain` base backups of the output directory (default 2), deletes the older ones, then runs `pg_archivecleanup -x .gz` inside the container against the start segment of the oldest backup kept (read from its `backup_label`). Only archived segments strictly older than that are deleted, compressed or not; when a kept backup's label cannot be read, nothing is deleted. The archive is therefore bounded by the WAL written since the oldest kept base backup: schedule `basebackup` weekly. Copy base backups and the archive offsite, encrypted, before they are pruned.
3. To restore to an instant T: stop the stack's writers (API, worker, migrate) and PostgreSQL; move the current data volume aside (never delete it); extract the base backup into an empty data volume; mount the WAL archive read-only at `/var/lib/postgresql/wal-archive`; add to `postgresql.auto.conf` `restore_command = 'f=/var/lib/postgresql/wal-archive/%f; if [ -f $f.gz ]; then gzip -dc $f.gz > %p; elif [ -f $f ]; then cp $f %p; else exit 1; fi'` (compressed segments, and plain ones archived before compression), `recovery_target_time = '<T, with time zone>'`, `recovery_target_action = 'pause'` and `archive_mode = 'off'`; create an empty `recovery.signal` in the data directory; start PostgreSQL alone.
4. Verify while paused: row counts, `select max(recorded_at) from decision_episode`, and the decision chain and ledger hashes (`bun scripts/db-backup.ts backup` then `verify` against that server checks both). Then `select pg_wal_replay_resume()` to open the database, remove the recovery settings, start the writers, and take a fresh base backup: the timeline changed.
5. Record what was lost between T and the incident; never edit a restored decision episode or ledger row to make it match.

## Decision system

Design and status: `docs/finance-os-intelligence/` (`IMPLEMENTATION_STATUS.md` is the progress journal). Everything below is admin-only; visitors get deterministic demo answers.

### First setup after deployment

1. Apply migrations (the `migrate` service). Migrations 0039-0046 add the point-in-time ledger, the decision layer, the research registries, the graph journal and the simulation tables, then harden them (one fill per simulated order, no fork of the decision chain, guarded intent transitions); they only create tables, constraints and triggers.
2. Seed venues and rules once: `pnpm db:seed:intelligence` (reads the root `.env`), or `bun packages/db/src/seeds/intelligence-seeds.ts` with `DATABASE_URL` set (idempotent; rules carry their official source and verification date).
3. Fill the ledger from the legacy tables: `bun scripts/ledger-backfill.ts --dry-run`, then without `--dry-run` (insert-only, never overwrites). Later syncs double-write by themselves.
4. In `/investissements/reglages`: declare the household profile (essential spending sets the safety buffer), approve a policy (until then the seed policy is used and flagged), classify every held ETF or fund (allocation abstains while a material line is unclassified).
5. Run a first decision cycle from the Investments page ("Lancer un cycle"), then enable `DECISION_CYCLE_ENABLED`, and when the Discord webhooks are set, `NOTIFICATION_RELAY_ENABLED`. `REGULATORY_REGISTERS_ENABLED` turns on the daily register snapshots; `FORECASTS_ENABLED` is on by default.

### Routine checks

- Decision history (Investments page): "Journal intègre" must show no anomaly. Each daily cycle re-hashes the whole journal and posts a system notice (Discord system channel, counts only) if an episode no longer matches its hash.
- Data quality issues on the decision explain every abstention: unknown essential spending, unclassified lines, stale prices, stale or unknown register status, rules to re-verify.
- `job_queue` health and `notification_outbox` dead letters: `select queue, status, count(*) from job_queue group by 1, 2` and `select channel, last_error_code, count(*) from notification_outbox where status = 'dead' group by 1, 2`. A `PRIVACY_GUARD` dead letter means a message with an amount was about to leave: treat it as a P1 defect.

### Incidents

- **Journal integrity notice**: episodes are append-only, so no write needs stopping; compare the stored rows with the last verified backup (`scripts/db-backup.ts verify` recomputes the chain on the restored copy) and find who used the maintenance escape (`finance_os.allow_ledger_mutation`). Never "fix" a hash.
- **Flash storm or wrong Flash**: Flash has a monthly budget and a 30-day cooldown per subject; to silence Discord immediately set `NOTIFICATION_RELAY_ENABLED=false` (pending notifications stay in the outbox). Find the episode from the short id in the message.
- **Register download broken** (format change, outage): the job keeps the last snapshot, refuses a snapshot under half the previous size, and venues turn `unknown` after 7 days, which blocks nothing but is reported. Fix the parser, rerun the job.
- **Provider sync wrote nothing to the ledger**: check `ingest_run` (status, stats); ledger writes are fail-soft and never block the legacy sync.
- **Simulation kill switch tripped** (`/dashboard/simulation/state`): repeated simulated rejections tripped it; inspect the intents' checks, then re-arm it with a reason. No real order exists anywhere in the system.
- **Hardening still to apply in production** (needs database administration): run the application with a role that cannot lift the append-only guard, and reserve `finance_os.allow_ledger_mutation` to a separate maintenance role. Until then, the chain head printed in the monthly Discord message and recorded in every backup manifest is the external anchor to compare with.

### Graph projection (Neo4j)

PostgreSQL holds the graph journal; Neo4j only serves a projection of it, so Neo4j needs no backup of its own: a lost or wrong projection is rebuilt from the journal.

- Enable: set `GRAPH_PROJECTION_ENABLED=true` on the API and the worker (the `neo4j` service and `NEO4J_USERNAME`/`NEO4J_PASSWORD` already exist), then run the first build: `DATABASE_URL=... REDIS_URL=... GRAPH_PROJECTION_HTTP_URL=http://neo4j:7474 NEO4J_USERNAME=... NEO4J_PASSWORD=... bun scripts/graph-projection.ts rebuild`. `catch-up` and `rebuild` take the worker's Redis lock, so they never write while the worker projects; without `REDIS_URL` they refuse unless given `--without-lock`, which is only correct once `GRAPH_PROJECTION_ENABLED=false` on the worker. Bun also loads a `.env` file from the current directory: run the script from a directory whose `.env` targets the intended environment, or pass `--env-file`.
- Check: `bun scripts/graph-projection.ts status` (lag behind the journal, whether a rebuild is required) and `verify` (compares every edge and its temporal bounds with the journal and records a `graph_snapshot` row). The worker verifies once a day by itself; `select status, edge_count, built_at from graph_snapshot order by built_at desc limit 5` shows the history.
- Incidents: Neo4j down or slow means the explorer answers `503 GRAPH_UNAVAILABLE`; decisions, Flash and reports do not read the graph and keep working. A failed daily verification is logged as an error and the worker rebuilds the projection; if it fails again, run `rebuild` by hand and compare the snapshot counts. A projection built from another database or a journal restored to an earlier point is detected (its checkpoint statement no longer matches) and must be rebuilt, never continued.
- Sizing: the graph bake-off chose Neo4j Community 5.26 at 1.5 GB (heap 512m, page cache 512m) for up to about 1.3 M edges; the household projection is several orders of magnitude smaller. Keep the transaction-log retention bounded (`NEO4J_TX_LOG_RETENTION`).

### Market forecasts and the alpha laboratory

Migrations 0047-0049 add the market data plane, the world graph provenance and the alpha laboratory (pre-registrations, verdicts, regime states, shadow decisions and their outcomes, counterfactual runs); all append-only.

- **Load and refresh market data.** `bun scripts/market-data/fetch-history.ts` (ECB, Binance public, Kraken; SEC EDGAR needs `SEC_EDGAR_USER_AGENT`, EODHD needs `EODHD_API_KEY`, each skipped when absent) writes a private local cache under `data/market-cache/` (gitignored, never committed: several sources forbid redistribution). EODHD stays within `EODHD_DAILY_CALL_BUDGET` calls a day (held ETFs first, then the stalest; `--isins=`, `--symbols=`, `--max-calls=`); the daily rotation is `bun --env-file=.env scripts/market-data/fetch-history.ts data/market-cache/eodhd-$(date -u +%F) --only=eodhd`; `bun scripts/market-data/load-cache.ts` loads it into PostgreSQL, idempotently. ETF prices without a key: download the issuer's NAV history and import it with `bun scripts/market-data/import-csv.ts <file.csv> --instrument=<id> --kind=bars --origin="…"` (validated strictly, rejected whole on any issue, idempotent). Yahoo and FRED are not used: their terms forbid automated collection or storage.
- **Daily cycle.** The worker's `research.forecasts.daily` job (on with `FORECASTS_ENABLED`) runs, in order: household flow forecasts, the market cycle (issue every catalog model on today's panel, resolve completed horizons, record the regime, run the learning loop, evaluate every gate), counterfactual portfolios, then shadow decision scoring. `bun scripts/market-data/forecast-cycle.ts` runs the market cycle once by hand, idempotent per origin session.
- **Read the state.** `select verdict, count(*) from experiment_verdict v join (select registration_hash, max(evaluated_at) e from experiment_verdict group by 1) l on l.registration_hash = v.registration_hash and l.e = v.evaluated_at group by 1` gives the current standings; `select model_id, model_version, registered_at from experiment_registration order by registered_at` lists every pre-registered model, the learned ones included (`market.learned.*`). Until a gate says PROMOTE, the honest status is "evidence collection active, no edge demonstrated".
- **Research, never promotion.** `bun scripts/research/walk-forward.ts` and `bun scripts/research/learning-loop.ts` run on the recorded history in research mode; every run is a `trial_registry` row or a `lab_hypothesis` labelled `research_backtest`. Their output motivates hypotheses and counts toward the trial number; it never changes a model's status.
- **Incidents.** A learned challenger that should not exist: it is only a candidate in shadow; let its gate reject it rather than deleting anything (a registration is never edited). A market source down: forecasts abstain as stale after their freshness limit and the decision falls back to the core. A meta engine error: the cycle logs it and the core decides alone; `DECISION_META_ENGINE_ENABLED=false` turns it off without a redeploy.

### Production health

`@finance-os/db/ops` evaluates the data plane from PostgreSQL (and the graph projector when it runs): market data freshness (latest bar of each tradable instrument against its calendar: one session late warns, three are critical), market forecasts issued today and resolutions overdue by more than 3 days (critical from 50), M0 calibration drift (90-day coverage of the 90 % interval outside [80 %, 97 %] with at least 30 resolutions is critical), graph projector lag (warning from 1 statement, critical from 500 or when a rebuild is required), decision-cycle recency (none for 36 h is critical), its slowest duration and abstention rate (warnings), notification dead letters over 7 days and notifications pending for over 6 h (warnings), backup age (critical after 26 h) and restore-verification age (critical after 8 days or when the last one failed), and WAL archiving (critical when the last archiving attempt failed).

- `GET /ops/production-health` gives the admin every check with its status, summary and metrics; visitors get a placeholder.
- The worker runs the same rules every `PRODUCTION_HEALTH_ALERTS_INTERVAL_MS` (1 h) and enqueues one P0 `discord_system` message per critical check and UTC day (idempotency key `system:health:<check>:<day>`); the relay delivers it when `NOTIFICATION_RELAY_ENABLED` and the system webhook are set. Messages carry counts, durations and technical percentages only, and are checked against the privacy guard before they are written. Warnings stay in the report and the logs.
- A critical check is a P1 until understood: stale market data means forecasts abstain; an overdue backlog or a calibration alarm means the evidence is not accruing honestly; an old backup or a failed verification means the next destructive step must wait.

### Paper execution boundary

The paper broker boundary (`packages/broker`, design record AF-08) is wired to PostgreSQL but stays disabled: no route proposes, approves or submits a paper order, and nothing anywhere can reach a live account (`live: does_not_exist`).

- `GET /dashboard/execution/paper/status` (admin): resolved environment (`simulation` unless the full `IBKR_PAPER_*` configuration and `PAPER_TRADING_AUTHORIZATION_PUBLIC_KEY` are valid; only variable names are reported), kill switch, and the authorization governing the paper account (window, caps, validity).
- `POST /dashboard/execution/paper/authorizations` (admin): stores an owner-signed authorization after verifying its Ed25519 signature with the configured public key; a window starting later may be stored ahead of time. Without a complete paper configuration it answers `409 paper_not_configured`; a bad signature or a reused nonce is refused and trips the kill switch.
- `POST /dashboard/execution/paper/authorizations/:nonce/revoke` (admin): records a revocation event (always allowed, configuration or not). Rows are append-only; never delete one.
- Executions, intents and approvals of the future paper path live in the same `exec_*` tables as the simulation (`environment = 'paper'`); `exec_paper_fill` keeps one row per broker execution id.

### Rollback

The decision system only adds tables; rolling the application image back leaves them in place and unread. Disable the schedulers (`DECISION_CYCLE_ENABLED`, `NOTIFICATION_RELAY_ENABLED`, `REGULATORY_REGISTERS_ENABLED`, `FORECASTS_ENABLED`, `GRAPH_PROJECTION_ENABLED`) and `DECISION_META_ENGINE_ENABLED` before rolling back to a version that predates them. Never drop the ledger or decision tables without a verified backup.

## BigZoo-OS domains

### Jobs

| Job | Runs in | Cadence | Switch (default) | Without credentials |
|---|---|---|---|---|
| Maison electricity sync (Conso API) | worker, Redis lock `home:energy:sync:lock` (15 min TTL) | tick `HOME_SYNC_TICK_MS` (5 min); provider called once a day between 06:00 and 10:00 Paris, one afternoon retry, backfill once | `HOME_ENERGY_SYNC_ENABLED` (on) | idle, `Non configuré` |
| Maison manual refresh | API records the request, worker runs it | owner action, cooldown `HOME_MANUAL_REFRESH_COOLDOWN_SECONDS` (1 h) | admin session | refused |
| Collector Chess.com, Riot, Data Dragon | `collector` (Go) | 24 h, 6 h, 24 h, ±10 % jitter, failed runs retried after at most 15 min | `COLLECTOR_ENABLED` (off), then `COLLECTOR_CHESSCOM_ENABLED`, `COLLECTOR_RIOT_ENABLED`, `COLLECTOR_DDRAGON_ENABLED` (on) | provider `unconfigured`, process healthy |
| Rift normalizer | worker | 1 min | `RIFT_NORMALIZER_ENABLED` (off) | nothing to read |
| Chess pipeline (normalize, engine analysis) | worker spawning `chess-core` and Stockfish | 5 min tick, at most 60 s of analysis per tick, one engine thread, 16 MB hash, 5 min job timeout, 3 attempts | `CHESS_ANALYSIS_ENABLED` (off), then `CHESS_CORE_BIN` and `CHESS_ENGINE_PATH` set (Compose defaults point at the binaries shipped in the worker image) | disabled, logged once |
| Reliability loop | worker | `RELIABILITY_INTERVAL_MS` (5 min) | `RELIABILITY_ENABLED` (off) | n/a |

The collector serves `/healthz` and `/readyz` on `COLLECTOR_HTTP_ADDR` (internal only); `/readyz` lists each provider's state and last run. Each run logs `collector run finished` and stores the same report in `ingest_cursor` (`provider`, `run:last`). `pnpm exec moon run collector:test` and `go run ./cmd/collector run --once --provider <name>` (from `apps/collector`) are the manual checks.

### Kill switches

- Collector: `COLLECTOR_ENABLED=false` idles every provider; per-provider switches stop one. Restart the container to apply.
- Normalizers: `RIFT_NORMALIZER_ENABLED=false`. Chess analysis: `CHESS_ANALYSIS_ENABLED=false` (the default; the scheduler logs `chess scheduler disabled: CHESS_ANALYSIS_ENABLED is off` and does not start), or unset `CHESS_CORE_BIN` or `CHESS_ENGINE_PATH`. Restart the worker to apply. Raw documents keep waiting (`processed_at` null) and are processed later.
- Maison: `HOME_ENERGY_SYNC_ENABLED=false`. Credential, consent and configuration errors already stop the schedule until the owner acts.
- Reliability and repair: `REPAIR_KILL_SWITCH=true`, `REPAIR_DISABLED_PROVIDERS`, the Santé page "Tout arrêter", or `POST /ops/reliability/kill-switch`; Discord back to dry run by unsetting `RELIABILITY_DISCORD_MODE` ([Reliability](bigzoo-os/reliability.md#how-to-stop)).
- Publication: the owner turns off `PUT /rift/owner/publication` or `PUT /chess/owner/publication`; visitors fall back to the showcase.
- Maison owner reads: every owner read of `/api/home/*` answers within 1.5 s (`OWNER_READ_DEADLINE_MS` in `apps/api/src/routes/home/router.ts`); past that, or if the database is unreachable, it fails soft with HTTP 503 and code `HOME_UNAVAILABLE` (`retryable: true`) and `/maison` renders its unavailable state instead of waiting for the driver timeout. Visitors still get the fixed demo data.

### Rift publication rules

Visitors see the synthetic showcase unless the owner enabled publication and every rule below holds (`apps/api/src/routes/rift/router.ts`, `service.ts`):

- **Production-key gate**: `PUT /rift/owner/publication` with `enabled: true` answers 409 `RIFT_PRODUCTION_KEY_REQUIRED` unless the last Riot collector run (`ingest_cursor` `riot`/`run:last`) reported `keyType: production` (`RIOT_API_KEY_TYPE=production`). Development and personal keys stay owner-only; the private preview (`GET /rift/owner/publication/preview`) always works.
- **Cutoff**: enabling records that run's `startedAt` once as `rift_owner_settings.production_key_since` (never moved; disabling keeps it). Visitors see only records fetched at or after it, and every published statistic is computed from that subset. Without the value, visitors get the showcase.
- **After migration 0060**: a publication enabled before the migration has no cutoff, so it serves the showcase until re-enabled. With a production-key run in place, send `PUT /rift/owner/publication` with `{"enabled": true}` again (the `/rift/reglages` toggle does the same) and check `/rift` as a visitor.
- **Coarse timestamps**: published projections reduce absolute timestamps (match start, mastery last play) to the UTC day and match durations to whole minutes; the owner view keeps exact values.
- **Opaque match ids**: public match ids are keyed hashes (HMAC-SHA-256 with the server-only installation salt `rift_owner_settings.public_id_salt`, created when publication is first enabled, migration 0059). Do not reset the salt: it would change every public match URL.

Source of the rules and Riot policies: [Integrations](integrations.md#riot-api-and-data-dragon-riftos).

### Resource limits (`docker-compose.prod.yml`)

`collector`: 0.25 CPU, 192 MiB, 32 pids, `GOMEMLIMIT=160MiB`, read-only root, no published port. The worker keeps its existing limit; the chess pipeline adds one Stockfish process with one thread and 16 MB hash while a tick runs. Measure the worker after enabling analysis before raising anything.

### Incidents and repairs

Provider states, incident taxonomy, Discord rules and repair modes A, B and C are in [Reliability](bigzoo-os/reliability.md). Domain triage:

- Maison `auth_required`: token expired or consent revoked; the owner renews consent and replaces `HOME_CONSO_API_TOKEN`. An HTML 403 from Conso API is an IP block: stop the sync, never retry in a loop.
- Riot 401 or 403: key expired (development keys deactivate every 24 hours) or revoked; the run stops. Replace `RIOT_API_KEY` and restart the collector.
- Chess.com 429: the collector serializes requests; repeated 429 means another client shares the IP.
- Chess pipeline `timeout` or `spawn` errors: check `CHESS_CORE_BIN` and `CHESS_ENGINE_PATH` exist in the worker image.
- A repair task (mode A) is read with `GET /ops/reliability/repairs/:id/task`; the synthetic rehearsal is `bun infra/repair/dry-run.ts` (no database, network or Discord).

### Rollback

Migrations 0054 to 0060 only add tables and, in 0059 and 0060, two nullable `rift_owner_settings` columns (`public_id_salt`, `production_key_since`). Turn the switches above off, then roll the images back; the previous release ignores the new tables. Keep them: dropping `ingest_raw_document` loses collected history that providers may no longer serve.

## Measured guardrails

- `pnpm check:bundle-budget` (`scripts/check-bundle-budget.mjs`) measures the built web client against `apps/web/bundle-budget.json`, scoped by route domain. Scopes: `shell` (entry and its static imports, paid by every page), `finance` (everything the Finance routes, hub and login can load beyond the shell), `maison`, `rift`, `chess` (the same for their route prefixes), and `core` (every chunk except those reachable only from Rift or Chess; it replaces the old single total). Each scope has `jsGzipBytes`, `jsRawBytes` and `largestJsChunkGzipBytes`; CSS keeps one global `cssGzipBytes`. A scope without a budget fails the check. CI fails when any budget is exceeded. Budgets are a measurement plus 5%: raise one only in the change that explains the growth, and update the `$comment` with the new measurement.
- Every web response carries the baseline security headers (`apps/web/src/lib/security-headers.ts`: nosniff, no-referrer, restrictive permissions policy, `DENY` framing, `frame-ancestors 'none'`, no indexing, HSTS on HTTPS in production) and a `server-timing: app;dur=<ms>` header. In production, pages rendered by the request middleware carry a strict content security policy with a fresh nonce per response: `script-src 'nonce-…' 'strict-dynamic'` (no inline script without the nonce, no eval, no script host), `object-src 'none'`, `default-src`/`connect-src 'self'`; TanStack Start puts the nonce on its scripts through the router's `ssr.nonce`, and `e2e/csp.spec.ts` fails on any violation. The Vite dev server keeps the baseline policy because it injects scripts without the nonce; requests slower than `WEB_SLOW_REQUEST_MS` (default 2000) are logged as `[web:ssr] slow request` without payloads.
- The API logs `api request completed` with `durationMs`, `status` and `requestId` for every request; correlate with the web `x-request-id`, which the `/api` proxy forwards unchanged.
