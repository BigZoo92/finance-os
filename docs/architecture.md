# Architecture

## Topology

```mermaid
flowchart LR
  B[Browser] --> W[apps/web]
  W -->|internal /api proxy| A[apps/api]
  A --> P[(PostgreSQL)]
  A --> R[(Redis)]
  R --> K[apps/worker]
  K --> A
  K --> P
  A --> G[knowledge-service]
  A --> Q[quant-service]
  G --> N[(Neo4j)]
  G --> V[(Qdrant)]
  K --> X[read-only providers]
  A --> X
```

Only `apps/web` receives public traffic. The API, worker, knowledge service, quant service, PostgreSQL, Redis, Neo4j, and Qdrant are internal runtime surfaces.

## Applications

| Application | Contract |
|---|---|
| `web` | TanStack Start SSR, route loaders, query cache, responsive Command Pixel UI, `/api` proxy |
| `api` | Elysia routes, admin/internal auth, normalized errors, bounded domain modules with public barrels and an enforced import boundary test, use-case slices composed by the route runtime, repositories |
| `worker` | Typed Redis queues, schedules, ingestion, derived recompute, heartbeat |
| `knowledge-service` | Internal temporal graph ingestion/retrieval with provenance and contradiction history |
| `quant-service` | Isolated read-only research/backtesting; no brokerage execution |

## Shared packages

- `finance-engine`: deterministic calculations and financial rules.
- `ai`: model/provider contracts, run status, and cost/audit primitives.
- `db`: Drizzle schema and PostgreSQL client.
- `env`: authoritative runtime schemas and diagnostics.
- `powens` and `external-investments`: provider clients, jobs, and normalization boundaries.
- `provider-contract` and `provider-runtime`: provider capability, health, redaction, and the Effect 3 operation policy (`provider-runtime/policy`: bounded timeout, transient-only exponential retry, cancellation through the caller's AbortSignal) that every external client goes through. New or materially rewritten application services are Effect-first (typed errors, Layers composed at the entry point, scoped resources, bounded concurrency); pure finance calculations and React stay plain. Rules: `finance-os-engineering-optimization`.
- `redis`: real and deterministic in-memory Redis contracts.
- `prelude`: shared errors/logging-safe primitives.
- `api-contract`: transport-only Zod schemas and inferred DTO types for the financial API responses shared by `api` and `web` (`null` means unknown, never 0).
- `styled-system`: Command Pixel design tokens as a Panda CSS preset, the single Panda config, and the generated (gitignored) styling runtime.
- `ui`: shared components built on the styled-system.

## Demo and admin

`demo` is resolved when no valid admin session exists. Routes use deterministic fixtures and never reach database/provider/write branches. `admin` may access live state after the appropriate session; the static `PRIVATE_ACCESS_TOKEN` is accepted only on the worker service routes declared in `apps/api/src/auth/service-routes.ts` (and on the token-only debug routes); it never stands in for the admin session on private reads or owner mutations. The API authenticates to the knowledge and quant services with the separate server-only `INTERNAL_SERVICE_TOKEN` (`x-internal-service-token`), which those services enforce on all routes except `/health` and `/version` and which production requires at startup. Powens callback state is HMAC-signed and is not an internal API token. The web root auth flow uses `/auth/me`; SSR uses `API_INTERNAL_URL`, while browsers stay on the `/api` proxy.

Mode separation is an execution boundary, not merely a UI flag. Tests must prove the forbidden calls are absent in demo.

## Data authority

1. Provider/source rows and deterministic fixtures are primary inputs.
2. Repositories normalize them into versioned domain contracts.
3. `finance-engine` produces deterministic calculations.
4. Analytics, knowledge graph, and LLM output are derived consumers, never execution dependencies or transaction sources of truth.

Every metric or chart names one canonical table/view, API contract, or demo fixture. Time window, timezone, freshness, currency/FX, null, and sampling assumptions belong with that contract.

## Decision system

The intelligence layer (design: `docs/finance-os-intelligence/`) adds a point-in-time ledger next to the legacy tables:

- Facts are append-only (PostgreSQL triggers) and carry three clocks: when they were true, when they became available, and when Finance-OS recorded them. The worker double-writes Powens, IBKR and Binance syncs into it; `scripts/ledger-backfill.ts` fills gaps from the legacy tables. A manual asset (`/patrimoine`) reaches it only when the owner picks an advisor wrapper: the API mirrors each admin write into ledger account `manual:<assetId>` (owner-declared wrapper, source `manual`) as one complete snapshot available from now, a cash line for Livret A, LDDS, LEP, current or other savings and one opaque unclassified line for investment wrappers; hiding, unsharing or deleting it records an empty snapshot and closes the account from that day. The mirror is fail-soft: the asset write stands and the response reports `ledger: synced | not_shared | failed`.
- A decision cycle (`POST /dashboard/intelligence/cycle`, admin or the worker on its service route) reads the ledger as known at its watermark, runs the deterministic core engine (`packages/finance-engine/src/decision`, sale taxes from `src/tax`) and appends a hash-chained decision episode. The Investments page, Flash, the Discord relay and the monthly summary all read stored episodes; none computes its own recommendation.
- Each cycle also states the household as graph assertions (accounts, wrappers, venues and their authorisation, holdings, asset classes, recommendations) in an append-only journal (`graph_assertion`), closing what stopped being true instead of deleting it. The worker projects that journal into Neo4j (`packages/db/src/graph-projection`): one edge per statement version with when it was known and when it held, every node labelled `FoEntity` so the projection shares the Neo4j Community database with the knowledge service without touching its `KnowledgeNode` graph. The projection is rebuildable from the journal at any time and is compared with it daily. `/dashboard/intelligence/graph/*` answers read-only questions as known at any instant (household exposure, venues at risk found by path, changes, an entity's history and reach); demo answers come from the same reference rules in memory. The decision engine never reads the graph.
- The research registry (forecasts, models, trials, lab hypotheses, theses, discarded opportunities) is evaluated with `src/evaluation`; nothing in it feeds the core engine. An edge is only reported when a pre-registered anytime-valid test rejects.
- Execution is simulation only: `/dashboard/simulation/*` proposes intents from stored recommendations, applies pre-trade controls, requires an approval bound to the order hash, and fills with a deterministic simulator. The paper boundary (`packages/broker`, with its PostgreSQL journal in `@finance-os/db/execution`) exists but stays disabled: `/dashboard/execution/paper/*` only reports its status and stores or revokes the owner-signed paper authorization; no route submits a paper order. The database allows `simulation` and `paper` intents only; no live adapter, type or configuration exists, and live would need new code, a migration and a separate written authorization.

## AlphaFabric: forecast, decide, learn

AlphaFabric (design records in `docs/finance-os-intelligence/alphafabric/`) stacks four layers on the decision system. Each layer reads the one below as known at its own cutoff; none writes back into a lower layer.

```mermaid
flowchart TB
  M[(Market data plane<br/>bars, series vintages, compositions)] --> P[Point-in-time panel]
  KG[(World knowledge graph<br/>promoted claims only)] --> X[Event exposures]
  P --> F[Forecast Engine<br/>M0 reference + challengers]
  X --> F
  F --> R[(Forecast registry<br/>append-only)]
  R --> G[Governance<br/>sealed pre-registrations, gates]
  R --> D[Meta Decision Engine<br/>over the Wealth Core]
  G --> D
  D --> E[(Decision episode<br/>hash-chained)]
  E --> S[(Shadow decisions)]
  E --> C[Counterfactual portfolios]
  S --> O[Outcomes, postmortems]
  R --> L[Learning loop]
  L --> G
```

- **World model.** `packages/market-data` fetches licensed public sources (ECB, Binance public, Kraken, SEC EDGAR; EODHD with a key; a strict manual CSV import) into the bitemporal market plane (migration 0047, append-only). `src/market/panel.ts` serves a `PointInTimePanel`: in `replay` mode only what was available and recorded at the cutoff, in `research` mode what was publicly available. Total returns are rebuilt from raw closes and corporate events. Look-ahead canaries assert that adding future data changes no forecast.
- **Forecast Engine** (`src/forecast/market`). The reference `market.m0.fhs_shrunk` (EWMA volatility, shrunk premium priors, yield anchor for bonds) is the champion from day one and is never removed; it needs 504 daily returns. Below that, from 120 returns, the separate short-history reference `market.m0s.short_history` (same skeleton, volatility shrunk toward an asset-class prior, parameter uncertainty drawn into every sample, dispersion widened ×1.4 after a research calibration check) is the reference, labelled "historique court (1 an)" in the contract, API and Investments page; it abstains wherever M0 applies, is never registered as a challenger and holds no ledger slot. Challengers (trend, cross-sectional momentum, GARCH, HAR, regime-scaled, event-conditioned, and parametric challengers born from postmortems) forecast the same targets on common random numbers, as 23-quantile return distributions. Models that cannot be tested cleanly with lawful data are listed in `UNTESTED_FAMILIES` with the reason. The daily worker job issues, resolves and scores every forecast prospectively (`apps/worker/src/forecasts/market-cycle.ts`).
- **Governance.** Each challenger is pre-registered once per horizon (sealed and hashed before any prospective evidence, with the grid its parameters came from), judged by `evaluateMarketGate` on paired prospective resolutions only, and every verdict is recorded, CONTINUE and REJECT included (migration 0049). Status changes only with the verdict; a REJECT after a PROMOTE is a rollback. A backtest never promotes.
- **Meta Decision Engine** (`src/decision/meta-engine`). The Wealth Core's output is turned into a complete CandidateSet per resource (surplus, each holding, satellites). Every candidate is scored on one shared scenario cube after fees and the dated French tax rules, by certainty equivalent and CVaR from the after-tax liquidation value. A candidate is selected only if its predictive gain over doing nothing clears `minActionGain + max(economic margin, 2·SE)`: the economic margin comes from 32 moment-matched draws of the expected returns and volatility level and from the worst plausible challenger view (veto only), so it does not shrink as the scenario count grows; an apparent gain that fails is an explicit abstention (`docs/finance-os-intelligence/alphafabric/qualification/03-decision-robustness.md`). Satellite tilts need a promoted strategy, and an LLM never sets an amount, tax, limit or probability. The engine fails soft: without forecasts or on error, the core decides alone (`DECISION_META_ENGINE_ENABLED`).
- **Evidence after the decision.** Rejected serious alternatives are frozen as shadow decisions and scored at 3 months and 1 year against the selection, with the same simulator, costs and taxes (`forecasts/alternatives-cycle.ts`). Counterfactual portfolios replay every arm from the candidates each episode recorded at decision time (`forecasts/counterfactual-cycle.ts`). The learning loop diagnoses the reference's calibration per segment and turns a significant miss into a lab hypothesis and a sealed, shadow-run challenger (`forecasts/market-learning.ts`). It never changes production directly.

## Request and job observability

The edge accepts or creates `x-request-id`; web, API, jobs, worker callbacks, logs, and safe error payloads propagate it. Logs are structured and secret-safe. Provider failures are isolated and reported as degraded states.

## Deployment architecture

Production Compose is `docker-compose.prod.yml`; the release workflow publishes web, API, worker, knowledge-service, and quant-service images to GHCR and updates the immutable `APP_IMAGE_TAG` in Dokploy. See [Deployment](deployment.md).
