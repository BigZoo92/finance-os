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
- `infra/docker/ops-alerts`: 5xx probes, service health, heartbeat freshness, and disk capacity.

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

Monitor changes require `node --test infra/docker/ops-alerts/monitor.test.mjs`.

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
pnpm smoke:api
pnpm smoke:prod
```

Release and rollback procedures are in [Deployment](deployment.md); provider boundaries are in [Integrations](integrations.md).

## Backup and verified restore

A backup is usable only after a restore has been verified; writing a dump proves nothing. `scripts/db-backup.ts` runs everything inside the PostgreSQL container (`docker exec`), so no password or client tools are needed on the host.

```text
bun scripts/db-backup.ts backup --container=<postgres container> --database=finance_os --user=finance_os --out=<directory outside the repository>
bun scripts/db-backup.ts verify --container=<postgres container> --user=finance_os --dump=<file>.dump
```

- `backup` writes `<db>-<UTC timestamp>.dump` (pg_dump custom format), its `.sha256` and a `.manifest.json` with the exact row count of every table read before and after the dump, the applied migrations and the number of append-only triggers. Files are owner-only, never overwritten, and refused inside the repository.
- `verify` restores into a scratch database on the same server, checks the checksum, the `pg_restore` exit code, every table's row count against the manifest range, the migrations, the append-only triggers and the decision journal's hash chain recomputed from the restored rows, drops the scratch database and writes a `.verify-<timestamp>.json` report. It prints `RESTORE VERIFIED` and exits 0 only when every check passes.
- Verified locally on 2026-10-11 against the disposable test database: 133 tables, 44 migrations, 33 append-only triggers, 27 decision episodes recomputed with no problem; a copy with 4 corrupted bytes was rejected (checksum and `pg_restore` failures, exit 1) and its scratch database removed.
- Production cadence (to schedule on the host): a daily `backup` followed by `verify` on the same host, then an offsite copy of the dump, checksum and manifest. Dumps contain personal financial data: encrypt before any offsite copy (the architecture study recommends `age` with an offline private key) and keep the private key off the server.
- Not yet in place, and blocked without production access: running the procedure on the production database, the offsite target, continuous WAL archiving for point-in-time recovery (pgBackRest or WAL-G), and a restore drill on a separate host.
- Before any destructive migration or data retirement: run `backup` then `verify`, and keep the verified dump until the change is confirmed.

## Decision system

Design and status: `docs/finance-os-intelligence/` (`IMPLEMENTATION_STATUS.md` is the progress journal). Everything below is admin-only; visitors get deterministic demo answers.

### First setup after deployment

1. Apply migrations (the `migrate` service). Migrations 0039-0046 add the point-in-time ledger, the decision layer, the research registries, the graph journal and the simulation tables, then harden them (one fill per simulated order, no fork of the decision chain, guarded intent transitions); they only create tables, constraints and triggers.
2. Seed venues and rules once: `bun packages/db/src/seeds/intelligence-seeds.ts` with `DATABASE_URL` set (idempotent; rules carry their official source and verification date).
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

- **Load and refresh market data.** `bun scripts/market-data/fetch-history.ts` (ECB, Binance public, Kraken; SEC EDGAR needs `SEC_EDGAR_USER_AGENT`, EODHD needs `EODHD_API_KEY`, each skipped when absent) writes a private local cache under `data/market-cache/` (gitignored, never committed: several sources forbid redistribution); `bun scripts/market-data/load-cache.ts` loads it into PostgreSQL, idempotently. ETF prices without a key: download the issuer's NAV history and import it with `bun scripts/market-data/import-csv.ts <file.csv> --instrument=<id> --kind=bars --origin="…"` (validated strictly, rejected whole on any issue, idempotent). Yahoo and FRED are not used: their terms forbid automated collection or storage.
- **Daily cycle.** The worker's `research.forecasts.daily` job (on with `FORECASTS_ENABLED`) runs, in order: household flow forecasts, the market cycle (issue every catalog model on today's panel, resolve completed horizons, record the regime, run the learning loop, evaluate every gate), counterfactual portfolios, then shadow decision scoring. `bun scripts/market-data/forecast-cycle.ts` runs the market cycle once by hand, idempotent per origin session.
- **Read the state.** `select verdict, count(*) from experiment_verdict v join (select registration_hash, max(evaluated_at) e from experiment_verdict group by 1) l on l.registration_hash = v.registration_hash and l.e = v.evaluated_at group by 1` gives the current standings; `select model_id, model_version, registered_at from experiment_registration order by registered_at` lists every pre-registered model, the learned ones included (`market.learned.*`). Until a gate says PROMOTE, the honest status is "evidence collection active, no edge demonstrated".
- **Research, never promotion.** `bun scripts/research/walk-forward.ts` and `bun scripts/research/learning-loop.ts` run on the recorded history in research mode; every run is a `trial_registry` row or a `lab_hypothesis` labelled `research_backtest`. Their output motivates hypotheses and counts toward the trial number; it never changes a model's status.
- **Incidents.** A learned challenger that should not exist: it is only a candidate in shadow; let its gate reject it rather than deleting anything (a registration is never edited). A market source down: forecasts abstain as stale after their freshness limit and the decision falls back to the core. A meta engine error: the cycle logs it and the core decides alone; `DECISION_META_ENGINE_ENABLED=false` turns it off without a redeploy.

### Rollback

The decision system only adds tables; rolling the application image back leaves them in place and unread. Disable the schedulers (`DECISION_CYCLE_ENABLED`, `NOTIFICATION_RELAY_ENABLED`, `REGULATORY_REGISTERS_ENABLED`, `FORECASTS_ENABLED`, `GRAPH_PROJECTION_ENABLED`) and `DECISION_META_ENGINE_ENABLED` before rolling back to a version that predates them. Never drop the ledger or decision tables without a verified backup.

## Measured guardrails

- `pnpm check:bundle-budget` measures the built web client (gzip and raw bytes, largest chunk) against `apps/web/bundle-budget.json`; CI fails when a budget is exceeded. Raise a budget only in the change that explains the growth.
- Every web response carries the baseline security headers (`apps/web/src/lib/security-headers.ts`: nosniff, no-referrer, restrictive permissions policy, `DENY` framing, `frame-ancestors 'none'`, no indexing, HSTS on HTTPS in production) and a `server-timing: app;dur=<ms>` header. In production, pages rendered by the request middleware carry a strict content security policy with a fresh nonce per response: `script-src 'nonce-…' 'strict-dynamic'` (no inline script without the nonce, no eval, no script host), `object-src 'none'`, `default-src`/`connect-src 'self'`; TanStack Start puts the nonce on its scripts through the router's `ssr.nonce`, and `e2e/csp.spec.ts` fails on any violation. The Vite dev server keeps the baseline policy because it injects scripts without the nonce; requests slower than `WEB_SLOW_REQUEST_MS` (default 2000) are logged as `[web:ssr] slow request` without payloads.
- The API logs `api request completed` with `durationMs`, `status` and `requestId` for every request; correlate with the web `x-request-id`, which the `/api` proxy forwards unchanged.
