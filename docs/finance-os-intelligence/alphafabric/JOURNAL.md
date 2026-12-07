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
- Database `finance_os_research` (same container) holds only real public data (ECB, Binance public, Kraken) and the prospective forecast registry started on 2026-10-21; `finance_os_af` is for tests (it contains fixtures). Reload with `bun scripts/market-data/load-cache.ts` and run `bun scripts/market-data/forecast-cycle.ts` daily (DATABASE_URL set).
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
| A | Market data providers (agent): ECB, Binance public, Kraken, SEC EDGAR, EODHD (key), strict manual CSV; Yahoo and FRED removed for licence reasons; requirements matrix and research universe | done (merged `0346164`) |
| B | Scientific evaluation (agent): DM-HLN, MCS, PBO/CSCV, DSR, e-process, effective resolutions, PIT tests, hierarchical calibration, pre-registered promotion gates | done (merged `c45824e`) |
| C | Scenario Hypercube (agent): TS evaluator and Gaussian-copula generator, experimental Rust crate bit-identical to TS, benchmark, GPU rejected | done (merged `66e73b6`, `6e22649`) |
| D | Paper-ready broker boundary (agent): `simulation`/`paper` only, Ed25519 owner-signed authorization, `DU` account guard, live gate always blocked | done (merged `460effc`) |
| E | Security and notification fixes (agent): Discord privacy guard, Flash policy, monthly report, nonce CSP | done (merged `4e12ccf`) |
| F | Dated research scan (regulation, tax, licences) | done (`0fc5b7c`) |
| 7 | Meta Decision Engine over the Wealth Core: full CandidateSet per resource, after-tax/fees CE and CVaR on one scenario cube, DO_NOTHING bar `max(minActionGain, 2·SE)`, shadow decisions | done (`7de096f`, `1014521`) |
| 8 | Alpha laboratory registry (migration 0049): sealed pre-registrations, verdicts, regime states, shadow decisions and outcomes, counterfactual runs | done (`e6032c2`) |
| 9 | Daily market forecast cycle and prospective governance: issue, resolve, regime, per-horizon gates, verdicts recorded (CONTINUE included) | done (`6f0d313`, `a0618d9`) |
| 10 | Real data: 8 287 crypto bars, 28 476 ECB FX, 30 444 ECB series in `finance_os_research`; first 80 prospective forecasts and 20 pre-registrations on 2026-10-21; crypto walk-forward recorded as research evidence | done (`a0c6895`) |
| 11 | Counterfactual portfolios (all arms) replayed from the candidates each episode recorded | done (`db0b8b7`) |
| 12 | Learning loop: segment diagnostics → postmortem → lab hypothesis → sealed challenger with its search grid → shadow; one open challenger per segment | done (`26d8e10`) |
| 13 | Shadow decisions scored at 3 m / 1 y against the selection (same simulator), sign-test scoreboard; episodes freeze regime, model versions and standings | done (`10d55ef`) |
| 14 | Event-conditioned challenger (families `event` and `graph`) fed by point-in-time graph exposures | done (`be48ec7`) |
| G | World seed (GLEIF/SEC/EIA/ISO/universe, 13 of 26 fund managers mapped, no index weights: licences), capture → raw episodes, model router with deterministic 8-K tier (gold set 40: precision 1.00, recall 41/42), research quarantine, mention resolution (migration 0050 `kg_mention`), promotion/retraction/cascade, projection `world-1` (public clock, look-through, event propagation, look-ahead canary on Neo4j), `KNOWLEDGE_PIPELINE_ENABLED` | done (worktree branch; model tiers tested with fakes only; 0050 collides with another lot's 0050 in `finance_os_af`, tests ran in `finance_os_af_kg`) |
| 15 | Gate power: pre-registered group-sequential looks (Pocock-type spending, DM-HLN at looks counted in non-overlapping resolutions) beside the e-process; coverage test in the learning loop; postmortem pattern from the segment test (found by demonstration 2) | done (`157cc0e`) |
| 16 | Event exposures from the PostgreSQL journal (recorded clock, research partition excluded, unknown weights counted) feed the event-conditioned challenger; forecasts store their explaining paths | done (`de72e8a`) |
| 17 | Demonstration 2, failed forecast → promotion or rejection (`demos/02-learning-loop.md`) and demonstration 1, world event → champion/challenger verdict (`demos/01-world-event.md`), both on the production worker code in simulated time | done (`998c387`, `1947e5b`) |
| 18 | GraphRAG versus RAG with a router and a hand-written gold set plus held-out phrasings (`benchmarks/2026-10-22-graphrag-vs-rag.md`) | done (`b5e8646`) |
| 19 | Pre-data amendment of registrations sealed without looks; real cycle of 2026-10-22 on `finance_os_research`: 86 forecasts, 22 amendments, event challenger registered (no world graph there yet, so it abstains) | done (`75173a3`) |
| H | Ops foundation (agent): named CI gates with a PostgreSQL 16 + Neo4j 5.26 integration job and a single `CI gate` check, secret scan; leakage canary suite (engine, PostgreSQL, Neo4j; two leaky mutants caught; it found and fixed a graph look-ahead: as-known-at reads exposed later revisions' closing instants); PostgreSQL paper journal and nonce store, admin authorization routes, `UNKNOWN → SUBMITTED`, still no submission route; production health checks to `#finance-system`; WAL archiving, restore drill in CI, ledger hash verification; migration 0051 | done (`b525b67`…`3d9d582`, merged `2200658`); the CI run itself, production WAL/PITR and backups not exercised (no access) |
| I | Product surfaces (agent): Investments v2 (plan versus doing nothing, options by resource, decision context), Performance dashboard (honest alpha status, counterfactual arms with intervals, forecast calibration, research ledger, shadow scoreboard), monthly report | done (merged `2ad85c4`) |
| 20 | Language-model forecast challenger, prospective only, opt-in (`MARKET_LLM_CHALLENGER_ENABLED`), versioned by model | done (`bf6688a`, `c2fbfe7`) |
| 21 | Security review of the whole branch: no critical, high or medium finding; four low findings fixed, one documented (corroboration by distinct publisher domains) | done (`a6897c9`) |
| 22 | Final report (`FINAL_REPORT.md`) | done |

## Blocked external actions

| Action | Reason | What exists instead |
|---|---|---|
| Production deployment, smoke tests on the deployed service | No access | Local validation |
| Production backups, PITR, offsite copy | No access | `scripts/db-backup.ts` (backup, verify with ledger hashes, drill, basebackup); WAL archiving configured in Compose; restore drill in CI |
| Real provider history (IBKR, Binance, Trade Republic, banks) | Credentials only in production | Import tools tested with fakes |
| Live LLM calls (extraction, LLM challenger, faithfulness) | No API key | Deterministic tiers; LLM tiers tested with fakes |
| Discord delivery | No webhook | Relay tested with fakes |

## Learning loop on real data (2026-10-21)

`bun scripts/research/learning-loop.ts` on `finance_os_research` (research walk-forward of M0, month-end cutoffs 2021-06 → 2026-09, BTC/ETH/SOL; research evidence only):

| Segment | Resolutions (independent) | 90 % coverage | PIT KS p | Implied scale | Outcome |
|---|---:|---:|---:|---:|---|
| crypto 7d | 176 (64) | 79.0 % | 0.037 | 1.40 | challenger `market.learned.vol_scale.crypto.7d@scale=1.40` pre-registered |
| crypto 30d | 173 (56) | 78.6 % | 0.027 | 1.35 | challenger `market.learned.vol_scale.crypto.30d@scale=1.35` pre-registered |
| crypto 90d | 167 (21) | 92.2 % | 0.429 | 1.05 | calibrated, nothing proposed |
| crypto 365d | 140 (5) | 94.3 % | 0.580 | 1.00 | calibrated (too few independent resolutions anyway) |

Both hypotheses are `lab_hypothesis` rows (origin `rule`, status `testing`, evidence source `research_backtest`). The same day's forecast cycle issued their first shadow forecasts (BTC, ETH, SOL; stablecoins abstain as outside the segment) and recorded 22 CONTINUE verdicts. Their gates count only forecasts issued after registration.

Environment notes: the sandbox refuses any path containing `shadow` (read and write), so the shadow-scoring modules are `counterfactual/alternatives.ts` and `forecasts/alternatives-cycle.ts`. An empty `apps/worker/src/forecasts/shadow-outcome-cycle.ts` was left by a refused write and must be deleted by hand (lint `no-empty-file`).

## Findings of 2026-10-22

- **The bounded e-process alone could not promote a realistic edge.** With score differences bounded by 1 but spread near 0.05, its bets are about a twentieth of the Kelly bet, so a 3 % CRPS edge needs about 600 independent rounds, beyond every stopping rule. Fixed by pre-registered group-sequential looks (`157cc0e`). The simulation in `promotion.test.ts` keeps false promotions under α at the H0 boundary and power above 90 % at the demonstration's effect. The 22 real registrations of 2026-10-21 had no resolution yet, so on 2026-10-22 each was amended before data (`75173a3`): same document plus the looks, a new registration time and an `amends` link. The originals stay in the registry, and only forecasts issued after the amendment count.
- **KS on PITs barely sees a too-narrow distribution** (p = 0.08 at 79 % coverage over 300 independent resolutions). The learning loop now adds a coverage test on independent resolutions; the two real crypto challengers qualify under both (p ≈ 0.003 and 0.004).
- **The world event challenger, as pre-registered, under-reacts.** In demonstration 1 its gain is real and stable but below the minimum effect, so it is rejected. A successor is a new hypothesis, not a re-tuning.
- **The retrieval bottleneck is the query planner.** The template planner parses no held-out phrasing; the router falls back to dated text retrieval without any time leak. A model planner emitting a validated `GraphQueryPlan` is the next measurable step once an API key exists.
- **Graph engine benchmark.** The 2026-10-10 bake-off (`scripts/graph-bakeoff/RESULTS.md`) already measured, at 1.3 M and 13 M edges: as-of filters, look-through, 1–2-hop propagation, crash under write and rebuild. Hybrid vector + graph was not measured: without an embedding model it would time random vectors only, and Qdrant already serves vectors.
- **Environment.** The test containers stopped with the machine and were restarted. Workspace links for `@finance-os/ai` and `@finance-os/market-data` were added by hand in `apps/worker/node_modules/@finance-os` because pnpm 11 is not installed here. Run `pnpm install` with pnpm 11.28 to restore them properly.

## Validations that need calendar time

| Validation | Earliest | What decides it |
|---|---|---|
| First market resolutions (crypto 7d) | 2026-10-28 | daily forecast cycle |
| Learned crypto 7d / 30d challengers: first gate rounds | 2026-10-28 / 2026-11-20 | per-horizon evidence plan (`marketEvidencePlan`) |
| Equity horizons (21 s / 63 s / 252 s) | needs licensed ETF history (EODHD key or manual CSV) | none issued yet |
| Shadow decisions at 3 m / 1 y | 3 months / 1 year after the first production episode with a meta decision | `alternatives-cycle` |
| Any promotion | months to years: the gates are sequential and pre-registered | `evaluateMarketGate` |
