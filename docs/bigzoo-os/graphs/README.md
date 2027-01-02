# BigZoo-OS graphs (P-11)

Three graphs, three different edge meanings. Do not read one as another.

| Graph | Edge means | Source | Regenerate |
|---|---|---|---|
| Package graph | `a` imports workspace package `b` (compile-time) | `moon project-graph --json`, cross-checked with `package.json` and `@finance-os/*` imports | `node docs/bigzoo-os/graphs/generate.mjs` |
| Task graph | task `a` runs after task `b` (Moon), job `b` needs job `a` (CI) | Moon task config, `.github/workflows/ci.yml` | same command |
| Runtime graph | a process calls or writes to another at run time | `docker-compose.prod.yml`, `apps/*/src`, `apps/collector/README.md` | by hand, below |

The first two live in [generated.md](generated.md). Run the generator from the repository root, outside the
sandbox (Moon needs its cache): it rewrites `generated.md`, and `--check` exits 1 when the file is stale.
Both modes exit 1 on a cycle or a domain-boundary violation.

## Result on 2026-12-07 (branch `feat/bigzoo-os-grand-transformation`, after 077fd427)

- 29 Moon projects, 49 import edges. Moon edges, declared `workspace:` dependencies and source imports
  give the same 49 edges: no undeclared import.
- No cycle in any of the three edge sets (Tarjan SCC in the generator), none between CI jobs.
- No domain-boundary violation: only applications (`api`, `worker`, `web`) depend on `home`, `rift` or
  `chess`; no domain package imports another, no platform package imports a domain (contract §5).
- Moon constraints (`.moon/workspace.yml`) also hold: `pnpm moon:validate` loads the graph with
  `enforceLayerRelationships` and the `frontend`/`backend`/`shared` tag rules.
- `collector` (Go), `chess-core` (Rust), `ops-alerts-go`, `hypercube` and the Python services have no
  import edge: they meet TypeScript through PostgreSQL, a subprocess or HTTP (runtime graph below).
- Negative test: adding `home → rift` and `provider-runtime ↔ home` to a copy of the Moon JSON
  (`--input <file>`) makes the generator report one cycle and two violations, exit 1.

## Runtime graph

Edge labels: `HTTP` request, `SQL` read or write, `spawn` child process, `file` shared file,
`HTTPS` external provider. Dashed: off by default (kill switch or missing credential).

```mermaid
flowchart LR
  B[Browser] -->|HTTPS, only public entry| W[web<br/>TanStack Start SSR]
  W -->|HTTP /api proxy, API_INTERNAL_URL| A[api<br/>Elysia]
  A -->|SQL| P[(PostgreSQL)]
  A -->|locks, queues| R[(Redis)]
  A -->|HTTP internal token| KS[knowledge-service]
  A -->|HTTP internal token| QS[quant-service]
  M[migrate<br/>one shot] -->|SQL 0000..0058| P
  K[worker<br/>Bun] -->|SQL| P
  K -->|queues, locks| R
  K -->|HTTP service routes| A
  K -.->|HTTPS Conso API, HOME_CONSO_API_TOKEN| EN[(Enedis via Conso API)]
  K -->|HTTPS read-only| FP[(Powens, IBKR, Binance, markets)]
  K -.->|spawn JSON Lines| CC[chess-core<br/>Rust CLI]
  CC -.->|spawn UCI| SF[Stockfish<br/>GPL-3.0]
  C[collector<br/>Go] -.->|SQL ingest_raw_document, ingest_cursor| P
  C -.->|HTTPS serial, User-Agent with contact| CH[(Chess.com PubAPI)]
  C -.->|HTTPS X-Riot-Token| RI[(Riot API)]
  C -.->|HTTPS| DD[(Data Dragon)]
  K -.->|SQL notification_outbox, relay| DS[(Discord webhook<br/>DISCORD_WEBHOOK_SYSTEM_URL)]
  OA[ops-alerts<br/>Go] -->|HTTP probes| W
  OA -->|HTTP probes| A
  OA -->|file heartbeat| K
  OA -->|HTTPS ALERTS_WEBHOOK_URL| DA[(Discord ops webhook)]
```

What flows through PostgreSQL (not drawn as calls):

- Rift and chess owner routes in `api` write `ingest_target`; `collector` reads the enabled rows.
- `collector` writes `ingest_raw_document`; the worker's rift normalizer (`RIFT_NORMALIZER_ENABLED`) and
  chess pipeline read it and set `processed_at`, then write `rift_*` and `chess_*` tables.
- `api` reads those tables for public (allowlist DTO) and owner responses; it never calls Riot,
  Chess.com, Enedis or an engine.
- The worker reliability loop (`RELIABILITY_ENABLED`) writes `integration_*`, `incident_*` and
  `repair_*`; in live Discord mode it adds rows to `notification_outbox`, which the existing relay
  (`NOTIFICATION_RELAY_ENABLED`) sends.

Not verified at run time on this machine: Docker, PostgreSQL and the real providers were not available,
so the runtime graph is read from code and Compose, not observed.
