# Configuration

## Sources of truth

- `packages/env/src/index.ts`: API and worker environment schemas and defaults.
- `packages/env/src/diagnostics.ts`: cross-runtime consistency checks.
- `apps/web/src/env.ts`: web build and server-runtime schema.
- `apps/knowledge-service/src/finance_os_knowledge/config.py` and `apps/quant-service/src/finance_os_quant/config.py`: Python service schemas and defaults.
- `.env.example`: local template without secrets.
- `.env.prod.example`: production template without secrets.
- `docker-compose.prod.yml`: runtime ownership and service wiring.
- `.github/workflows/release.yml`: build-time variables and deployment inputs.

Do not maintain a second exhaustive variable table in Markdown. When an environment contract changes, update the schema, the applicable example, Compose/workflow wiring, diagnostics, tests, and this guide only if operator behavior changes.

## Local setup

Create `.env` from `.env.example` only when it does not already exist. The root `.env` is a local convenience: it never overrides a variable that the process already received from the shell, CI, Compose, or Dokploy. Validate without printing values:

```text
pnpm env:check
pnpm env:check:compose
pnpm env:check:parity
```

Use `.env.production.local` only for local production-like validation; production secrets belong in Dokploy.

[Local development](local-dev.md) walks through running the stack on one machine with real accounts. It covers host addresses in `.env`, `pnpm db:migrate`, `pnpm db:seed:intelligence`, port conflicts, the admin password, Powens, IBKR Flex, and Binance. `pnpm db:migrate` and the `pnpm db:seed:*` commands read the root `.env` through `bun --env-file`. A missing file is ignored, and a variable already supplied by CI or Compose still wins.

## Ownership

| Configuration | Consumers | Notes |
|---|---|---|
| URLs, auth, encryption, database, Redis | API/worker/server-side web | never expose secrets to client code |
| `TEST_DATABASE_URL`, `TEST_NEO4J_URL`, `TEST_NEO4J_PASSWORD`, `TEST_PG_CONTAINER` | integration tests and CI gates only | disposable PostgreSQL (migrated; tests create their own databases on it), a disposable Neo4j whose `FoEntity` nodes may be cleared, and the PostgreSQL container the restore drill runs `pg_dump`/`pg_restore` in; CI sets throwaway literals for its service containers; never a production database or password |
| `API_INTERNAL_URL` | web SSR, web `/api` proxy, worker | internal service URL read at request time (never baked into the web build); browser uses `/api` |
| `PRIVATE_ACCESS_TOKEN` | API and worker | static server-only token accepted only on the worker service routes listed in `apps/api/src/auth/service-routes.ts` and on the token-only debug routes, never as an admin session for private reads or owner mutations; forbidden on the web container: SSR calls act with the visitor's session cookie only, and the `/api` proxy strips server credential headers sent by browsers |
| `AUTH_SESSION_SECRET` | API | HMAC-signs the admin session cookie and the distinct Powens callback state |
| Powens credentials/config | API and worker as declared in schemas | codes/tokens never logged |
| IBKR/Binance credentials | API/worker server runtime only | no database credential store or browser DTO |
| `IBKR_FLEX_STATEMENT_WAIT_MS`, `IBKR_FLEX_STATEMENT_POLL_INTERVAL_MS` | worker | how long each Flex query waits for IBKR to finish generating its statement (default `150000`, at most 15 min) and the first pause between `GetStatement` polls (default `5000`; later pauses grow by 1.5x up to 30 s, and an error 1018 pacing answer waits at least 30 s). When the budget runs out, the run fails with the retryable `PROVIDER_STATEMENT_NOT_READY` ("Relevé IBKR pas encore prêt"). The IBKR connection lease grows with the query count so it always outlasts the wait |
| model/provider keys | API/worker only | prompts/logs contain no key or raw sensitive payload |
| knowledge/quant service config and `INTERNAL_SERVICE_TOKEN` | API and Python services | internal network only; the API sends the shared token as `x-internal-service-token`, the Python services require it on every route except `/health` and `/version` once set, and production sets `INTERNAL_SERVICE_AUTH_REQUIRED=true` so they refuse to start without it |
| `ALERTS_*` webhook settings | ops-alerts only | webhook URL/headers remain secret |
| `OPS_ALERTS_GO_REPLICAS`, `OPS_ALERTS_BUN_REPLICAS` | compose only (default 1 and 0) | rollback switch between the Go monitor and the Bun monitor; never both at 1 |
| `ALERTS_BACKUP_STATUS_FILE`, `ALERTS_BACKUP_MAX_AGE_HOURS`, `ALERTS_RESTORE_VERIFY_MAX_AGE_DAYS` | ops-alerts only | optional: the `backup-status.json` written by `scripts/db-backup.ts`, mounted read-only into the container; alerts (`backup_stale`) when the latest backup is older than 26 h, the latest restore verification older than 8 days, failed, or missing. Unset disables the check |
| `PRODUCTION_HEALTH_ALERTS_ENABLED`, `PRODUCTION_HEALTH_ALERTS_INTERVAL_MS` | worker | on by default, hourly: evaluates the data-plane health checks (`/ops/production-health`) and enqueues one P0 `#finance-system` message per critical check and day through the outbox; delivered only when the relay and the system webhook are configured |
| `BROKER_ENVIRONMENT`, `IBKR_PAPER_GATEWAY_URL`, `IBKR_PAPER_GATEWAY_ALLOWED_HOSTS`, `IBKR_PAPER_ACCOUNT_ID`, `IBKR_PAPER_TIMEOUT_MS`, `PAPER_TRADING_AUTHORIZATION_PUBLIC_KEY` | API only (forbidden on web, ops-alerts and the Python services) | paper execution boundary, disabled: `simulation` by default; `paper` resolves only with an https gateway on the allowlist (never a public IBKR host), a `DU…` paper account and an Ed25519 **public** key (a private key is refused), otherwise it falls back to `simulation` and `/dashboard/execution/paper/status` names the missing variables. Configuration alone never submits anything: no submission route exists, and a stored owner-signed authorization, an approval bound to the order hash and an armed kill switch are each required. There is no live value. `IBKR_FLEX_*` are never read here |
| `REGULATORY_REGISTERS_ENABLED`, `REGULATORY_REGISTERS_RAW_DIR` | worker | opt-in (default `false`, also off in safe mode) daily download of the ESMA interim MiCA register and the AMF PSAN/CASP export over HTTPS (`www.esma.europa.eu`, `www.data.gouv.fr`); failures are recorded as failed checks and surface as stale registers after 7 days; the raw directory must be a writable volume (the worker root filesystem is read-only), unset keeps no raw file |
| `FORECASTS_ENABLED` | worker | on by default (no external call): a daily job on the durable queue registers the pre-registered household-flow models, issues the month's two forecasts in its first ten days from complete past months only, and resolves and scores them once the month has closed and the ledger covers it |
| `MARKET_LLM_CHALLENGER_ENABLED` | worker | off by default and off in external-integrations safe mode. With `AI_ANTHROPIC_API_KEY` (else `AI_OPENAI_API_KEY`) on the worker, the daily market cycle asks the model for five return quantiles per instrument and horizon from a point-in-time context, and scores them in shadow as the challenger `market.llm.quantiles`. Its version names the model, so a new model is a new experiment. Calls go through the extraction router's cache and are capped by `KNOWLEDGE_EXTRACTION_DAILY_BUDGET_USD` and `KNOWLEDGE_EXTRACTION_MONTHLY_BUDGET_USD`. Without a key it is not run. Prospective evidence only |
| `GRAPH_PROJECTION_ENABLED`, `GRAPH_PROJECTION_HTTP_URL`, `GRAPH_PROJECTION_INTERVAL_MS` | API and worker (interval: worker) | off by default; projects the graph assertion journal into Neo4j over its HTTP API (`http://neo4j:7474` in compose) with the existing `NEO4J_USERNAME`/`NEO4J_PASSWORD`. The worker projects new statements every interval (default 5 min) and compares the projection with the journal once a day, rebuilding it on drift; the API answers the read-only graph explorer. While off, the explorer reports the projection as disabled and decisions are unaffected |
| `KNOWLEDGE_PIPELINE_ENABLED`, `KNOWLEDGE_PIPELINE_INTERVAL_MS`, `SEC_EDGAR_USER_AGENT`, `KNOWLEDGE_RAW_DIR`, `KNOWLEDGE_EXTRACTION_DAILY_BUDGET_USD`, `KNOWLEDGE_EXTRACTION_MONTHLY_BUDGET_USD` | worker | off by default and off in external-integrations safe mode; one leased run per interval (default 6 h) seeds the world graph, captures SEC filings of the watchlist and stored news as raw episodes, extracts and promotes claims (`docs/advisor.md`). SEC is called only with a declared User-Agent (`Name contact@domain`, EDGAR fair-access policy); without it the SEC stage is skipped. The raw directory, when set, must be a writable volume. Model tiers use `AI_ANTHROPIC_API_KEY` (else `AI_OPENAI_API_KEY`) only if the operator gives that key to the worker; without one every model task answers `not_configured`. Extraction spend is capped by the two budgets |
| `NEO4J_TX_LOG_RETENTION`, `NEO4J_TX_TIMEOUT` | compose (`neo4j`) | transaction-log retention of the Neo4j container (default `512M size`; the graph bake-off measured 0.8 to 5.9 GB of logs with the image default) and the server-side ceiling of any transaction (default `120s`; an aborted HTTP call does not stop its query) |
| `AI_DECISION_NARRATIVE_ENABLED` | API | off by default; with `AI_ANTHROPIC_API_KEY`, lets the admin ask for a plain-language explanation of a stored decision. The model receives only enumerated facts (no name, no amount, no free text from providers) and may not write any figure; a narrative that fails verification is kept for audit and never shown |
| `DECISION_META_ENGINE_ENABLED` | API | on by default: each decision cycle reads the latest registered market forecasts, scores every candidate (doing nothing, keeping cash, parking, the core plan and its variants, other wrappers, holding a line) on a shared scenario cube after fees and taxes, stores the CandidateSet in the episode and the rejected alternatives as shadow decisions. Without market data or forecasts, or on any error, the Wealth Core decides alone and the episode says so. `false` is the rollback switch |
| `LEGACY_ADVISOR_RECOMMENDATIONS_ENABLED` | API and worker | off by default: the decision system (`/dashboard/intelligence/*`) is the only source of current recommendations. While off, the legacy channels are retired without deleting any data: `POST /dashboard/advisor/investment-plan/generate` and `POST /dashboard/advisor/journal` answer `410 SUPERSEDED_BY_DECISION_SYSTEM`, stored plans and journal entries stay readable (plans marked `superseded: true`), `GET /dashboard/advisor/recommendations` returns an empty list marked `superseded`, `POST /dashboard/advisor/run-daily` answers `200` with `status: "skipped"`, the `investment-action-plan` and `advisor-context` refresh jobs are skipped with reason `superseded`, and the worker does not schedule the legacy daily run. Set it to `true` on both services only to roll back |
| `DECISION_CYCLE_ENABLED`, `DECISION_CYCLE_INTERVAL_MS`, `DECISION_MONTHLY_DAY`, `DECISION_MONTHLY_HOUR` | worker | off by default; each tick asks the API (`POST /dashboard/intelligence/cycle`, service route) for a daily check that only records a decision when something changed; the first tick after the monthly day and hour (Paris time) runs the monthly cycle once per month |
| `NOTIFICATION_RELAY_ENABLED`, `NOTIFICATION_RELAY_INTERVAL_MS`, `DISCORD_WEBHOOK_FLASH_URL`, `DISCORD_WEBHOOK_MONTHLY_URL`, `DISCORD_WEBHOOK_SYSTEM_URL` | worker only | off by default; delivers the notification outbox to the configured channels only (`#finance-flash`, `#finance-monthly`, `#finance-system`); webhook URLs are secrets (forbidden on web, never logged). Discord carries P0/P1 text only: a P2 message, or one with an amount in any currency form, a crypto or security quantity, an IBAN, an account or card number or an ISIN (and, at P1, a percentage) is dead-lettered with `PRIVACY_GUARD` and the rule name, never sent. Sends on one webhook are spaced by 2 s, Discord rate-limit buckets and 429s are honored, and each outcome increments the daily Redis counter `notifications:metrics:delivery:count:<channel>:<outcome>:<code>:<day>` |
| `REGULATORY_REGISTERS_ENABLED`, `REGULATORY_REGISTERS_RAW_DIR` | worker | off by default and off in external-integrations safe mode; one idempotent daily job downloads the ESMA interim MiCA registers and the AMF export, keeps the raw files by SHA-256 in the raw directory (a named volume in production), records register snapshots and state changes; a snapshot under half the size of the previous one is refused |
| `EODHD_DAILY_CALL_BUDGET` | API and `scripts/market-data/fetch-history.ts` | default `20` (the free plan): hard cap on EODHD calls per UTC day, shared through the `provider_call_budget` table by the dashboard quote refresh, the trading lab and the history fetch. Each call is booked before it is sent, a refused booking skips the call (no retry), a failed call stays booked. On the free plan, set `MARKET_DATA_EODHD_ENABLED=false` so the quote refresh leaves the budget to the held ETFs' history |
| `VITE_*` | browser bundle | public flags and display values only |

The external-investment credential names are `BINANCE_SPOT_API_KEY`, `BINANCE_SPOT_API_SECRET`, `IBKR_FLEX_TOKEN`, and `IBKR_FLEX_QUERY_IDS`.

## BigZoo-OS domains

Every BigZoo-OS name is optional: without it the feature stays off or idle and the service boots. Source column: `env` = validated schema in `packages/env/src/{home,chess,rift,reliability}.ts` (spread into the API and worker schemas of `index.ts`; the reliability flags are validated as strings, so a typo such as `REPAIR_MODE=D` fails the boot, and `readReliabilityConfig` in `packages/integrations/src/config.ts` applies the defaults and clamping); `Go` = parsed by the collector at startup (an invalid value stops it with the variable name). Compose column: whether `docker-compose.prod.yml` passes it today; a name not passed keeps its default in production.

| Name | Service | Secret | Default | Source | Compose |
|---|---|---|---|---|---|
| `HOME_CONSO_API_TOKEN` | worker | yes | unset (sync idle) | env | yes |
| `HOME_CONSO_API_PRM` | worker | personal data, server only, 14 digits | unset (sync idle) | env | yes |
| `HOME_ENERGY_SYNC_ENABLED` | worker | no | `true` | env | yes |
| `HOME_LOAD_CURVE_ENABLED` | worker | no | `false` | env | yes |
| `HOME_CONSO_API_BASE_URL`, `HOME_CONSO_API_USER_AGENT`, `HOME_CONSO_API_TIMEOUT_MS` | worker | no | `https://conso.boris.sh/api`, `BigZoo-OS Maison (usage personnel)`, `20000` | env | no |
| `HOME_BACKFILL_DAYS`, `HOME_RECONCILIATION_DAYS`, `HOME_SYNC_TICK_MS` | worker | no | `730` (max 1095), `14`, `300000` | env | no |
| `HOME_MANUAL_REFRESH_COOLDOWN_SECONDS` | API | no | `3600` (300 to 86400) | env | yes |
| `RIFT_NORMALIZER_ENABLED` | worker | no | `false` | env | yes |
| `CHESS_CORE_BIN`, `CHESS_ENGINE_PATH` | worker | no | unset in the schema; Compose defaults to `/opt/chess/bin/chess-core` and `/opt/chess/stockfish/stockfish`, where the worker image ships them | env | yes |
| `CHESS_ANALYSIS_ENABLED` | worker | no | `false` (kill switch: the analysis scheduler also needs both paths) | env | yes |
| `RELIABILITY_ENABLED` | API, worker | no | `false` | env | yes |
| `RELIABILITY_DISCORD_MODE` | worker | no | `dry_run` (`live` sends through the outbox) | env | yes |
| `RELIABILITY_INTERVAL_MS`, `RELIABILITY_NOTICE_CAP_PER_HOUR` | worker | no | `300000`, `4` | env | no |
| `REPAIR_ENABLED` | worker | no | `false` | env | yes |
| `REPAIR_KILL_SWITCH`, `REPAIR_DISABLED_PROVIDERS` | API, worker | no | `false`, empty | env | yes |
| `REPAIR_MODE`, `REPAIR_AUTO_MERGE`, `REPAIR_MAX_ATTEMPTS`, `REPAIR_COOLDOWN_MINUTES`, `REPAIR_TIMEOUT_MS` | worker | no | `A`, `false`, `3`, `1440`, `600000` | env | no |
| `REPAIR_MODE_B_ENABLED` | owner's local runner only | no | `false` | env | no (refused in containers) |
| `REPAIR_MODE_C_ENABLED` | worker | no | `false` | env | no |
| `REPAIR_MODE_C_API_KEY` | worker | yes | unset | env | no |
| `REPAIR_MODE_C_BUDGET_RUN_USD`, `REPAIR_MODE_C_BUDGET_DAILY_USD`, `REPAIR_MODE_C_BUDGET_MONTHLY_USD`, `REPAIR_MODE_C_MAX_INVOCATIONS_PER_DAY` | worker | no | `0` (mode C unavailable) | env | no |
| `COLLECTOR_ENABLED` | collector | no | `false` | Go | yes |
| `COLLECTOR_CHESSCOM_ENABLED`, `COLLECTOR_RIOT_ENABLED`, `COLLECTOR_DDRAGON_ENABLED` | collector | no | `true` | Go | yes |
| `COLLECTOR_DATABASE_URL` | Compose, passed to the collector as its `DATABASE_URL` | yes | unset: falls back to the application `DATABASE_URL`; set it to a least-privilege role ([deployment](deployment.md)) | Compose | yes |
| `DATABASE_URL` (inside the collector) | collector | yes | unset (providers `unconfigured`); Compose fills it from `COLLECTOR_DATABASE_URL`, then the app `DATABASE_URL` | Go | yes |
| `CHESSCOM_CONTACT` | collector | no (use an operator address) | unset (Chess.com idle) | Go | yes |
| `RIOT_API_KEY` | collector only | yes | unset (Riot idle) | Go | yes |
| `RIOT_API_KEY_TYPE` | collector | no | `development` | Go | yes |
| `RIOT_COHORT_ENABLED` | collector | no | `false` | Go | yes |
| `COLLECTOR_LOG_LEVEL`, `COLLECTOR_MAX_BODY_BYTES` | collector | no | `info`; Go default `33554432`, Compose default `16777216` | Go | yes |
| `COLLECTOR_HTTP_ADDR`, `COLLECTOR_HTTP_TIMEOUT`, intervals, request budgets, `RIOT_MATCH_*`, `RIOT_COLLECT_TIMELINES`, `RIOT_COHORT_*` bounds, `DDRAGON_LOCALES`, `DDRAGON_VERSIONS` | collector | no | see [collector README](../apps/collector/README.md#environment) | Go | no |
| `COLLECTOR_REPLICAS` | Compose only | no | `1` | Compose | n/a |

`RIOT_API_KEY` never goes to the API, worker or web: the API and worker never call Riot. `HOME_CONSO_API_TOKEN` and the PRM never go to the API or web. The client bundle check (`pnpm check:client-bundle`) fails on provider credential names in the browser bundle. `.env.example` does not list these names yet (not verified in this session: reading it was denied).

## Feature flags

Flags may gate an unavailable provider or experimental advisory surface, but they must not weaken authorization or make analytics an execution dependency. Demo behavior remains deterministic with any flag combination. Default-off capabilities need explicit fail-soft copy.

## Secret handling

- Generate high-entropy `AUTH_SESSION_SECRET`, `APP_ENCRYPTION_KEY`, `PRIVATE_ACCESS_TOKEN`, and `INTERNAL_SERVICE_TOKEN` values outside the repo.
- Never put a secret in `VITE_*`, Docker build args, GitHub variables, URLs, fixtures, screenshots, logs, or documentation examples.
- Keep provider tokens encrypted at rest using the existing envelope.
- Rotate by updating runtime secret storage and restarting only the consumers; verify redaction and health afterward.

## Production validation

Before deployment, run `pnpm env:check:prod` with a local non-committed production file or use the equivalent Dokploy values. Render Compose with placeholders and run `pnpm docker:check`. Never paste the resolved secret-bearing Compose output into an issue or agent prompt.
