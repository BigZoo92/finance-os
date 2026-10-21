# AlphaFabric — durable journal

> Living status of the AlphaFabric mandate (owner brief of 2026-10-21), kept in the repository so the work survives context compaction and session changes. Git history holds the details; this file holds the state, the open lots, the blocked actions and the facts a new session must know. Update it at the end of every lot.

## Mandate and hard limits

- Transform `intelligence/v1` into AlphaFabric: World Model → Forecast Engine → Decision Engine → Execution Intent, Wealth Core preserved, Alpha Laboratory gated by prospective evidence.
- Never: transmit a real order, connect a live broker able to trade, move money, enable live automation, bypass authorization, exfiltrate or commit a secret, destroy data without a verified restore, hide a failing test, present a backtest as prospective evidence, alter an experiment after the fact.
- Paper order capability is built but stays disconnected until the written authorization the project contract requires; live needs a new, distinct, written authorization.

## Environment facts (2026-10-21)

- Branch `alphafabric/v1` from `intelligence/v1` (`18e653c`, 59 commits over `main` `b89dfdd`). Nothing pushed.
- Shell: `node` lives in `~/.nvm/versions/node/v24.21.0/bin` (prefix `PATH` explicitly); `bun` 1.3.13 at `/opt/homebrew/bin`; `pnpm` not on PATH; git needs `GIT_CONFIG_GLOBAL=/dev/null` in the sandbox and an explicit `-c user.name -c user.email` to commit.
- Docker is reachable only outside the sandbox. Disposable test containers: `finance-os-test-pg` (PostgreSQL 16, `127.0.0.1:55432`, database `finance_os_af` created fresh on 2026-10-21 because `finance_os_test` holds an earlier draft of migration 0048) and `finance-os-test-neo4j` (HTTP `127.0.0.1:57474`, password from the container's `NEO4J_AUTH`). DB tests need the sandbox disabled (local TCP). Never touch other containers.
- Bun's `expect(query).rejects` does not drive postgres.js lazy queries (the test hangs): await them in try/catch.
- A hook forbids `rm`; `oxlint`/`oxfmt` need `node` on PATH (a wrapper script in `$TMPDIR/nodebin`).
- `git merge` must run outside the sandbox (it cannot lstat `.env.example` inside).
- `.claude/settings.json` shows as modified in the working tree: not ours, never staged.
- Rust toolchain: `~/.cargo/bin/cargo` 1.96.1 (outside the sandbox).
- Python 3.14 venv in `apps/quant-service/.venv` (numpy, pandas only).
- Outbound HTTP works through the sandbox proxy with `NODE_USE_ENV_PROXY=1` for Node fetch. Reachable on 2026-10-21: ECB Data API, Yahoo chart, Binance public data (`data-api.binance.vision`), Kraken public, FRED graph CSV, SEC EDGAR, AMF, ESMA, CoinGecko. Stooq 403, GDELT 429, ALFRED timeout.
- No production access (Dokploy, VPS, production env, CDN), no provider credentials, no LLM API key, no Discord webhook in this environment.

## Lots

| Lot | Scope | Status |
|---|---|---|
| 0 | Claim matrix (`00_CLAIM_MATRIX.md`), design (`01_DESIGN.md`), PIT market contracts and panel with first leakage canaries, forecast and regime contracts | done (`d2299d1`) |
| 1 | Market data plane in PostgreSQL: migration 0047 (bars, series vintages, fund compositions, instrument profiles; append-only), set-based idempotent writer, `loadMarketStore` | done (`eecfd6e`) |
| 2 | Forecast Engine: M0 `market.m0.fhs_shrunk`, challengers (TSMOM, XSMOM, GARCH, HAR, carry, regime-scaled), meta-model (reference until promotion), walk-forward scoring with canaries | done (`ffc56d1`, `86d6fab`) |
| 3 | World knowledge graph: ontology `world-1`, resolution, contradictions, promotion, retraction cascade; migration 0048 (provenance columns, quarantine CHECK, bitemporal view, entities, evidence, dependencies, invalidations, contradictions, extraction cache/calls) | done (`8a93951`) |
| 4 | Regime engine (agent): PIT features, 3-state HMM forward filter, Ledoit–Wolf OOD, CUSUM | done (`f41ceae`, merged `8321c46`) |
| 5 | Portfolio simulator (next-session fills, explicit costs, wrapper taxes, delistings), performance metrics | done (`a5894ae`) |
| 6 | Outcome attribution and computed postmortems | done (`9dcd9f2`) |
| A–F | Parallel agents: market-data adapters, evaluation statistics and promotion gates, Scenario Hypercube, paper-ready broker, security fixes, research scan | running |
| KG runtime | World seed (GLEIF/SEC/EIA/ISO/universe, 13 of 26 fund managers mapped, no index weights: licences), capture → raw episodes, model router with deterministic 8-K tier (gold set 40: precision 1.00, recall 41/42), research quarantine, mention resolution (migration 0050 `kg_mention`), promotion/retraction/cascade, projection `world-1` (public clock, look-through, event propagation, look-ahead canary on Neo4j), `KNOWLEDGE_PIPELINE_ENABLED` | done (worktree branch; model tiers tested with fakes only; 0050 collides with another lot's 0050 in `finance_os_af`, tests ran in `finance_os_af_kg`) |

## Blocked external actions

| Action | Reason | What exists instead |
|---|---|---|
| Production deployment, smoke tests on the deployed service | No access | Local validation |
| Production backups, PITR, offsite copy | No access | `scripts/db-backup.ts` |
| Real provider history (IBKR, Binance, Trade Republic, banks) | Credentials only in production | Import tools tested with fakes |
| Live LLM calls (extraction, LLM challenger, faithfulness) | No API key | Deterministic tiers; LLM tiers tested with fakes |
| Discord delivery | No webhook | Relay tested with fakes |

## Validations that need calendar time

Filled as engines start issuing prospective forecasts.
