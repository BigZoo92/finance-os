# Deployment

## Release contract

Production uses immutable GHCR images orchestrated by Dokploy from `docker-compose.prod.yml`.

`.github/workflows/release.yml` publishes seven images:

- `finance-os-web`
- `finance-os-api`
- `finance-os-worker`
- `finance-os-knowledge-service`
- `finance-os-quant-service`
- `finance-os-ops-alerts` (Go)
- `finance-os-collector` (Go, distroless, `apps/collector/Dockerfile`)

`.github/workflows/ghcr-cleanup.yml` does not prune the `-collector` package yet.

The exact repository prefix comes from `GHCR_IMAGE_NAME`; tags are a release tag and a commit SHA. Do not use mutable `latest` deployment semantics.

## Runtime topology

`web` is the only public service. API, worker, collector, ops-alerts, knowledge-service, quant-service, Neo4j, Qdrant, PostgreSQL, and Redis remain on the internal network. The `/api` proxy never relays a visitor's `x-forwarded-for`, `x-real-ip` or `forwarded`: it sends the API (login rate limit) the TCP peer, or, when the peer is on a private network (the edge proxy), the last `x-forwarded-for` entry the edge wrote. Publish `WEB_PORT` to the edge only (for example `WEB_PORT=127.0.0.1:3000`): a host port reached through Docker's userland proxy also appears private. API `/db/health` queries PostgreSQL and requires the private token. PostgreSQL archives its WAL to the separate `postgres_wal_archive` volume, prepared by the one-shot `postgres-wal-archive-init` service before the server starts ([Operations](operations.md#point-in-time-recovery-wal-archive)). Schema migrations run once per release in the `migrate` service (`bun packages/db/src/migrate.ts`, the same API image); the API starts only after it completes successfully and never migrates at startup.

Health contracts:

- web: `/healthz`
- API: `/health`
- worker: heartbeat file shared with healthcheck and ops-alerts
- collector: `/collector healthcheck` (GET `/healthz` on its internal port); `/readyz` lists provider states. It starts after `migrate` and stays healthy while idle (`COLLECTOR_ENABLED=false`)
- internal Python services: their Compose health checks

### Collector service

- Image: job `build_and_push_collector` in `release.yml` builds `apps/collector/Dockerfile` (context `apps/collector`, `linux/amd64`, distroless static, non-root) into `<GHCR_IMAGE_NAME>-collector`, tagged with the release tag and the commit SHA like every other image; `sync_dokploy` waits for it. CI job `collector-go` builds the same Dockerfile on every pull request.
- Compose: service `collector` in `docker-compose.prod.yml`, command `serve`, `restart: unless-stopped`, read-only root filesystem, `cap_drop: ALL`, `no-new-privileges`, no published port, internal network `finance_os_internal` only, limits 0.25 CPU, 192 MiB and 32 pids (`GOMEMLIMIT=160MiB`), replicas from `COLLECTOR_REPLICAS` (default 1). It depends on `migrate` (completed) and `postgres` (healthy).
- Environment: `DATABASE_URL`, `COLLECTOR_ENABLED` (default `false`), the per-provider switches, `CHESSCOM_CONTACT`, `RIOT_API_KEY` (secret, this service only), `RIOT_API_KEY_TYPE`, `RIOT_COHORT_ENABLED`, `COLLECTOR_LOG_LEVEL`, `COLLECTOR_MAX_BODY_BYTES`; the rest keeps the binary defaults ([Configuration](configuration.md#bigzoo-os-domains)).

Recommended before enabling the collector (security review finding 11): give it a dedicated least-privilege PostgreSQL role instead of the application `DATABASE_URL`, so a compromised collector cannot read or change Finance data. The privileges match the queries in `apps/collector/internal/pgstore/pgstore.go`; `ingest_cursor` needs `UPDATE` because cursors are upserted (`ON CONFLICT … DO UPDATE`). Run once as the database owner, with the password typed at the `psql` prompt (`\password bigzoo_collector`), never in a file or command line:

```sql
CREATE ROLE bigzoo_collector LOGIN;
GRANT CONNECT ON DATABASE finance_os TO bigzoo_collector;
GRANT USAGE ON SCHEMA public TO bigzoo_collector;
GRANT SELECT ON ingest_target TO bigzoo_collector;
GRANT SELECT, INSERT, UPDATE ON ingest_cursor TO bigzoo_collector;
GRANT SELECT, INSERT ON ingest_raw_document TO bigzoo_collector;
GRANT USAGE ON SEQUENCE ingest_raw_document_id_seq TO bigzoo_collector;
```

Then point the collector's `DATABASE_URL` (a separate Dokploy value, not the shared one) at that role. Today Compose passes the shared `${DATABASE_URL}` to the collector, so this needs a dedicated variable in `docker-compose.prod.yml` (lead-owned; not done). Not verified: the grants were not applied to a real PostgreSQL in this session; check with `collector run --once` and `/readyz` after the change. Rollback: point `DATABASE_URL` back to the shared value; `DROP ROLE bigzoo_collector` only after revoking its grants.

## Normal release

1. CI (`.github/workflows/ci.yml`) blocks the merge and the release on: the secret scan, root tooling, skills/docs drift, lint, format, types, unit tests, the migration journal (drift check and a fresh PostgreSQL apply), the named gates (PIT and leakage canaries, security, SSR privacy, graph reconstruction, decision replay, forecast scoring, simulation invariants, operations), the integration job on PostgreSQL 16 and Neo4j 5.26 (db, API and worker integration suites, leakage canaries through the databases, graph rebuild, restore drill), Python checks, builds, the client bundle denylist and budget, E2E demo flows, the Docker build smoke, and the polyglot jobs `ops-alerts-go`, `collector-go` (gofmt, vet, race tests, module hygiene, govulncheck, image build) and `chess-core` (Rust fmt, clippy, tests, release build). Branch protection requires the single `CI gate` check, which passes only when all of them passed; the optional Rust `Hypercube` job never blocks. The job graph is in [BigZoo-OS graphs](bigzoo-os/graphs/generated.md#ci-job-graph-needs).
2. Release builds and optionally pushes all seven images.
3. The workflow updates Dokploy Compose and `APP_IMAGE_TAG`.
4. Dokploy pulls immutable images and restarts the stack.
5. The workflow verifies the persisted tag; operators run post-deploy probes.

Required GitHub/Dokploy values are defined by the workflow, Compose, and [Configuration](configuration.md). Store secrets in GitHub secrets or Dokploy runtime values, not repository files.

## Pre-deploy checks

```text
pnpm check:ci
pnpm env:check:parity
pnpm docker:check
pnpm docker:build:smoke
```

`pnpm check:ci` mirrors the database-free part of CI; the integration gates run with `pnpm ci:gate <id>` against a disposable PostgreSQL and Neo4j (see [Operations](operations.md#useful-checks)).

Migration 0051 (`0051_paper_execution_journal`) only adds tables (`exec_paper_fill`, `ops_backup_run`), a nullable column (`exec_intent_event.occurred_at`) and append-only triggers, and lets the order guard accept one write of `exec_intent.broker_order_id`; the previous release never writes that column, so rolling the image back across it is safe. Enabling WAL archiving (`archive_mode`) takes effect when PostgreSQL restarts with the new Compose file.

BigZoo-OS migrations apply in journal order in one `migrate` run: `0054_reliability_runtime`, `0055_home_energy`, `0056_ingest_collector`, `0057_rift`, `0058_chess_lab` ([ADR 008](bigzoo-os/adr/008-sequential-migrations-lead.md)). They only create tables (39, prefixes `integration_`, `incident_`, `repair_`, `home_`, `ingest_`, `rift_`, `chess_`); no existing table is altered, so the previous release runs on the migrated schema. Take a verified backup first ([Operations](operations.md#backup-and-verified-restore)). New services and jobs ship disabled: enable them one at a time after the release is healthy (collector, then normalizers, then chess analysis, then reliability), see the [French operator guide](bigzoo-os/guide-fr.md) §7.

For routing/proxy changes also exercise `pnpm smoke:api` locally against the intended runtime.

## Post-deploy checks

1. Confirm the deployed `APP_IMAGE_TAG` and commit SHA.
2. Check web `/healthz` and the proxied API health path.
3. Confirm API, worker heartbeat, collector, PostgreSQL, Redis, knowledge, quant, Neo4j, Qdrant, and ops-alerts health (`ops-alerts` is the Go image with its own healthcheck; `ops-alerts-bun-rollback` stays at 0 replicas, see [ops-alerts (Go)](../infra/docker/ops-alerts/go/README.md#migration-the-next-release-deploys-it)).
4. Open demo mode first; it must work even if providers are unavailable.
5. In admin mode inspect provider diagnostics and data quality before running manual refresh, then `/ops/production-health` (WAL archiving active, backups recorded) and `/dashboard/execution/paper/status` (environment `simulation` unless paper was deliberately configured; `live: does_not_exist`).
6. Run `pnpm smoke:prod --base https://<host>/api` with credentials supplied through the documented environment contract. The base is the API behind the web edge; the web `/health` and `/version` probes run against the host root.

## Rollback

Set Dokploy `APP_IMAGE_TAG` to the last known-good immutable tag and redeploy the same Compose file. Verify health and smoke probes. Database migrations must remain backward compatible across the rollback window; any destructive migration requires a separate reviewed rollout and recovery plan.

Across 0054 to 0058: turn `COLLECTOR_ENABLED`, `RIFT_NORMALIZER_ENABLED`, `RELIABILITY_ENABLED` off and unset the chess binaries, then roll the images back; leave the new tables in place (the previous release ignores them). Restore the pre-release backup only if data integrity is in doubt, and accept that it loses everything written since.

## Incident boundaries

Do not expose the API publicly to work around routing problems, disable auth checks for probes, or print resolved secrets. If only a provider/internal advisory service fails, keep the core cockpit online and follow [Operations](operations.md).
