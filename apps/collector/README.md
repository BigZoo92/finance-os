# Collector (Go)

Fetches Chess.com PubAPI, Riot API and Data Dragon documents into the raw ingestion tables `ingest_raw_document`, `ingest_cursor` and `ingest_target` (`docs/bigzoo-os/contract.md` §6). It never normalizes: the rift and chess TypeScript normalizers read `ingest_raw_document` and set `processed_at`. Rift and chess owner routes write `ingest_target`; the collector only reads it (enabled rows).

Contracts: `contracts/ingest-raw-document.schema.json`, `contracts/ingest-target.schema.json`, fixtures in `contracts/fixtures/ingest-*`, checked by `internal/ingest/contract_test.go` and `packages/db/src/schema/ingest.test.ts`.

## Modes

| Command | Behavior |
|---|---|
| `collector serve` | Default container command. Runs each ready provider on its cadence (±10 % jitter, startup jitter up to 1 min, cadence resumed from the last run after a restart, failed runs retried after at most 15 min) and serves `/healthz` and `/readyz` on `COLLECTOR_HTTP_ADDR`. SIGTERM stops runs and the probe server (exit 0). |
| `collector run --once [--provider chesscom\|riot\|ddragon]` | One run per ready provider, then exit: 0 on success or idle, 1 when a run failed. |
| `collector healthcheck` | Container healthcheck (distroless has no shell): GET `http://127.0.0.1:<port>/healthz`. |
| `collector version` | Build version. |

`/healthz` is liveness. `/readyz` returns 503 only when a configured database is unreachable, and lists each provider's state (`ready`, `disabled`, `unconfigured`) and last run. Both are internal: never publish the port.

## Environment

Secrets are marked. They come from the container environment only and are never logged (they format as `[redacted]`).

| Name | Default | Purpose |
|---|---|---|
| `COLLECTOR_ENABLED` | `false` | Global kill switch. False: every provider idles, the process stays healthy. |
| `COLLECTOR_CHESSCOM_ENABLED`, `COLLECTOR_RIOT_ENABLED`, `COLLECTOR_DDRAGON_ENABLED` | `true` | Per-provider kill switches. |
| `DATABASE_URL` (secret) | none | PostgreSQL. Missing: every provider is `unconfigured` and idles. |
| `COLLECTOR_HTTP_ADDR` | `:8090` | Internal probe listener. |
| `COLLECTOR_LOG_LEVEL` | `info` | `debug` logs every provider request (no URL query, no header). |
| `COLLECTOR_HTTP_TIMEOUT` | `30s` | Per request. |
| `COLLECTOR_MAX_BODY_BYTES` | `33554432` | Response body limit (1 KiB to 256 MiB). |
| `CHESSCOM_CONTACT` | none | Required for Chess.com: contact (e-mail or URL) put in the User-Agent, as the PubAPI asks. Not a secret, but use an operator address. |
| `COLLECTOR_CHESSCOM_INTERVAL` | `24h` | Cadence. |
| `COLLECTOR_CHESSCOM_MAX_REQUESTS` | `500` | Requests per run (retries count). |
| `COLLECTOR_CHESSCOM_MIN_GAP` | `250ms` | Pause between two serial requests. |
| `RIOT_API_KEY` (secret) | none | Required for Riot. Sent only as `X-Riot-Token`. |
| `RIOT_API_KEY_TYPE` | `development` | `development`, `personal` or `production`: sets the starting rate limits and is recorded in each run report. |
| `COLLECTOR_RIOT_INTERVAL` | `6h` | Cadence. |
| `COLLECTOR_RIOT_MAX_REQUESTS` | `250` | Requests per run. |
| `RIOT_MATCH_HISTORY_MAX` | `100` | Newest match ids considered per target and queue (max 1000). |
| `RIOT_MATCH_QUEUES` | all | Default queue filter, for example `420,440`; a target's `queues` wins. |
| `RIOT_COLLECT_TIMELINES` | `true` | Also store Match-V5 timelines. |
| `RIOT_COHORT_ENABLED` | `false` | Opt-in cohort sample (see below). |
| `RIOT_COHORT_PLATFORM`, `RIOT_COHORT_QUEUE`, `RIOT_COHORT_TIER`, `RIOT_COHORT_DIVISION` | none, `RANKED_SOLO_5x5`, none, `I` | Cohort source: one League-V4 entries page. |
| `RIOT_COHORT_MAX_PLAYERS`, `RIOT_COHORT_MATCHES_PER_PLAYER` | `10`, `5` | Bounds, hard-capped at 50 and 20. |
| `COLLECTOR_DDRAGON_INTERVAL` | `24h` | Cadence. |
| `DDRAGON_LOCALES` | `fr_FR,en_US` | Locales of the static files. |
| `DDRAGON_VERSIONS` | `1` | Newest versions collected (max 5). |

Intervals are Go durations (`30m`, `6h`), at least `1m`. An invalid value stops the process at startup with the variable name (never its value).

## Providers and quotas

- **Chess.com PubAPI** (no key). Serial requests only, identifying User-Agent, `If-None-Match`/`If-Modified-Since` from stored ETag and Last-Modified, `Cache-Control: max-age` respected. First run backfills every archive month (resumable when the budget cuts it), then each run revalidates profile, stats, the archive list and the current and previous months; closed months are fetched once. Data is refreshed by Chess.com at most every 12 to 24 hours: never present it as real time. Game `tcn` is dropped (redundant with the PGN).
- **Riot API** (key). Account-V1 (Riot ID or PUUID, regional `americas`/`asia`/`europe`, SEA platforms use `asia`), Summoner-V4, League-V4 entries, Champion-Mastery-V4 and Challenges-V1 by PUUID on the platform host, Match-V5 ids, matches and timelines on the regional host. Rate limits follow `X-App-Rate-Limit`, `X-Method-Rate-Limit`, their `-Count` headers and `Retry-After` per routing value and method, starting from the personal-key limits (20/s, 100/2 min). 429 and 5xx are retried with full-jitter backoff (3 retries); 401/403 stop the run. Matches are immutable and fetched once. Other players are pseudonymized per match (`anon-…`) and lose their Riot ID; the owner and `consentedPuuids` keep theirs.
- **Riot key types.** A development key expires every 24 h and a personal key serves the developer or a small private community: neither may run a public product. Data collected with either is owner-only and must not power a public feature (contract §9); public mode stays on the synthetic showcase until a production key is approved.
- **Cohort** (default off). One League-V4 entries page of the configured tier, the first N players, their M latest matches, stored as `riot:cohort-match:*` with every participant pseudonymized. Bounded by the caps above and by the run budget.
- **Data Dragon** (no key). `versions.json` (1 h freshness), then `champion`, `item` and `runesReforged` JSON per version and locale, fetched once per published version.

## Run reports

Each provider run logs `collector run finished` (`provider`, `runId`, `status` = `ok`/`partial`/`failed`, `requests`, `inserted`, `unchanged`, `notModified`, `fresh`, `budgetExhausted`, `errors` by code, `keyType`) and stores the same report as the `ingest_cursor` row `(provider, 'run:last')`. Error codes: `budget_exhausted`, `unauthorized`, `not_found`, `gone`, `http_<status>`, `body_too_large`, `invalid_json`, `invalid_target`, `network`, `store`, `canceled`. Logs are JSON lines on stdout with `service: collector`; they never contain a key, a URL query or a payload.

## Develop

```sh
cd apps/collector
gofmt -l .                     # must print nothing
go vet ./...
go test -race ./...            # httptest fakes only: never the real APIs
go mod verify && go mod tidy -diff
go run golang.org/x/vuln/cmd/govulncheck@v1.10.0 ./...
COLLECTOR_TEST_DATABASE_URL=postgres://… go test ./internal/pgstore   # disposable database only
node bench/run.mjs             # Q-03 benchmark, see BENCHMARK.md
pnpm exec moon run collector:test   # from the repository root
```

After changing a raw-document fixture payload, refresh its hash with `go test -run Contract ./internal/ingest -update`.
