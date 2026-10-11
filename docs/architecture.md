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
- `provider-contract` and `provider-runtime`: provider capability, health, redaction, and the Effect 3 operation policy (`provider-runtime/policy`: bounded timeout, transient-only exponential retry, cancellation through the caller's AbortSignal) that every external client goes through.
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

- Facts are append-only (PostgreSQL triggers) and carry three clocks: when they were true, when they became available, and when Finance-OS recorded them. The worker double-writes Powens, IBKR and Binance syncs into it; `scripts/ledger-backfill.ts` fills gaps from the legacy tables.
- A decision cycle (`POST /dashboard/intelligence/cycle`, admin or the worker on its service route) reads the ledger as known at its watermark, runs the deterministic core engine (`packages/finance-engine/src/decision`, sale taxes from `src/tax`) and appends a hash-chained decision episode. The Investments page, Flash, the Discord relay and the monthly summary all read stored episodes; none computes its own recommendation.
- Each cycle also states the household as graph assertions (accounts, wrappers, venues and their authorisation, holdings, asset classes, recommendations) in an append-only journal (`graph_assertion`), closing what stopped being true instead of deleting it. The worker projects that journal into Neo4j (`packages/db/src/graph-projection`): one edge per statement version with when it was known and when it held, every node labelled `FoEntity` so the projection shares the Neo4j Community database with the knowledge service without touching its `KnowledgeNode` graph. The projection is rebuildable from the journal at any time and is compared with it daily. `/dashboard/intelligence/graph/*` answers read-only questions as known at any instant (household exposure, venues at risk found by path, changes, an entity's history and reach); demo answers come from the same reference rules in memory. The decision engine never reads the graph.
- The research registry (forecasts, models, trials, lab hypotheses, theses, discarded opportunities) is evaluated with `src/evaluation`; nothing in it feeds the core engine. An edge is only reported when a pre-registered anytime-valid test rejects.
- Execution is simulation only: `/dashboard/simulation/*` proposes intents from stored recommendations, applies pre-trade controls, requires an approval bound to the order hash, and fills with a deterministic simulator. The database refuses any intent outside the `simulation` environment and no broker adapter exists; a real connection needs a new adapter, a migration and the owner's separate written authorization.

## Request and job observability

The edge accepts or creates `x-request-id`; web, API, jobs, worker callbacks, logs, and safe error payloads propagate it. Logs are structured and secret-safe. Provider failures are isolated and reported as degraded states.

## Deployment architecture

Production Compose is `docker-compose.prod.yml`; the release workflow publishes web, API, worker, knowledge-service, and quant-service images to GHCR and updates the immutable `APP_IMAGE_TAG` in Dokploy. See [Deployment](deployment.md).
