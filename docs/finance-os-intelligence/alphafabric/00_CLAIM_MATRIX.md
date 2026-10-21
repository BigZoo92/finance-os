# AlphaFabric — claim matrix of the `intelligence/v1` final report

> Internal audit, 2026-10-21, branch `alphafabric/v1` from `intelligence/v1` (`18e653c`). Each claim of `../FINAL_REPORT.md` is confronted with the code and its tests. Statuses are distinct and never merged:
> **MISSING** (no code) · **EXISTS** (code, no meaningful test) · **TESTED** (unit or integration tests exist and were read) · **PRODUCTION-VERIFIED** (observed on the deployed service) · **PROSPECTIVELY-VALIDATED** (scored on outcomes posterior to issuance).
> Nothing of `intelligence/v1` was pushed or deployed, so no row can be PRODUCTION-VERIFIED, and no forecast has resolved prospectively, so no row can be PROSPECTIVELY-VALIDATED.

## 1. Security

| Claim | Code evidence | Test evidence | Status | Gap |
|---|---|---|---|---|
| SSR never forwards the server token | `apps/web/src/lib/api.ts` `apiFetch`, `lib/api-proxy.ts` | `api.test.ts`, `api-proxy.test.ts` (unit) | TESTED | Token rotation and CDN purge never done |
| CSP, HSTS, anti-framing, Cache-Control on SSR | `lib/security-headers.ts`, `lib/ssr-response.ts` (`no-store` default) | `start.test.ts` (unit) | TESTED | CSP only sets `frame-ancestors`, `base-uri`, `form-action`: no `default-src`/`script-src`, so no XSS mitigation |
| Private token only on declared service routes | `apps/api/src/auth/service-routes.ts` `SERVICE_TOKEN_ROUTES` (8), `auth/guard.ts` | `service-routes.test.ts` (unit) | TESTED | No HTTP-level test against a mounted route |
| Failed queries never serialized in SSR HTML | `features/ssr-dehydration.ts` `shouldDehydrateQuery` | `ssr-dehydration.test.ts` (3) | TESTED | — |
| Logs never carry SQL parameters or DB messages | `packages/prelude/src/logging/json-logger.ts` `toErrorLogFields`, worker `safe-error-message.ts` | `json-logger.test.ts`, `safe-error-message.test.ts` | TESTED | Detection is heuristic |
| Admin never sees demo data | `features/auth-session-loss.ts`, `features/*/api.ts` | `markets/api.test.ts`, `powens/api.test.ts`, `-fail-soft-pages.test.tsx` | TESTED | — |
| Discord carries no amounts (`PRIVACY_GUARD`) | worker `notification-relay.ts` `violatesPrivacy`, `AMOUNT_PATTERN` | `notification-relay.test.ts` (1 case) | TESTED, **defective** | Regex misses `900 euros`, `€900`, `7,6 k€`: P1 privacy bug |

## 2. Data preservation

| Claim | Code evidence | Test evidence | Status | Gap |
|---|---|---|---|---|
| Binance read-only full export | `packages/external-investments/src/binance-history-export.ts`, `scripts/exports/binance-history.ts` | `binance-history-export.test.ts`, allowlist test (fakes) | TESTED | Never run with real credentials; `scripts/exports/*.test.ts` not in CI |
| IBKR Flex archive | `ibkr-flex-archive.ts`, `scripts/exports/ibkr-flex-archive.ts` | `ibkr-flex-archive.test.ts`, `exports-cli.test.ts` | TESTED | Same |
| Trade Republic import | `trade-republic-import.ts` | `trade-republic-import.test.ts` | TESTED (parser only) | Nothing writes Trade Republic data to the ledger |
| Backup with verified restore | `scripts/db-backup.ts` `verify` (scratch DB, counts, triggers, chain) | `db-backup.test.ts` (count parsing only) | EXISTS | No automated restore test; not scheduled; not in CI; "135 tables" was a manual run |
| Register snapshots with raw files | `schema/decision.ts` `regRegisterSnapshot`, worker `registers/*` | `registers.integration.test.ts` (needs DB) | TESTED | Integration test not run in CI |

## 3. Point-in-time ledger

| Claim | Code evidence | Test evidence | Status | Gap |
|---|---|---|---|---|
| Append-only facts (triggers) | migrations 0039–0045 `finance_os_forbid_ledger_mutation` | `ledger/repository.integration.test.ts` (CI `database` job) | TESTED | `ledger_account`, `ledger_instrument`, `ingest_run` mutable; session `SET LOCAL` override exists |
| Three clocks | `schema/ledger.ts` (`occurred_at`/`observed_at`/`price_at`, `available_at`, `recorded_at`) | same | TESTED | Only alias and classification have validity ranges |
| Double write from every sync | worker `ledger/writer.ts`, `external-investments-sync.ts` | `ledger.integration.test.ts` (not in CI) | TESTED (partly) | **False for prices and FX**: `recordPrices`/`recordFxRates` have no production caller, `ledger_price` and `ledger_fx_rate` are never fed |
| As-of reads | `ledger/repository.ts` `holdingsAsOf`, `transactionsAsOf`, `pricesAsOf`, `fxRateAsOf`, `classificationsAsOf` | repository integration tests | TESTED | — |
| Corrections versioned | `recordTransactions` (`version`, `supersedes_id`, `content_hash`) | "versions corrections…" | TESTED | Holding snapshots not versioned |
| Look-ahead canary | — | — | **MISSING** | The report's "fails when the bound is removed" was a manual check |

Coverage against the required fact list: transactions, positions, cash, regulatory registers, decisions, forecasts, outcomes, experiments, model versions are covered. Tax rules partial (code rule set without legislative stage; `reg_rule` has stages but the engine reads `includeProposed: false`). **Missing**: tax lots, prices (table never written), FX (never written), corporate actions (no read/write path), fundamentals, macro vintages (`market_macro_observation` has no vintage), filings, news/events in the PIT ledger (`news_article` is mutable).

## 4. Decision engine

| Claim | Code evidence | Test evidence | Status | Gap |
|---|---|---|---|---|
| Twelve actions incl. ABSTAIN, with what/how much/account/when/why/tax/risks/alternatives/invalidation | `finance-engine/src/decision/engine.ts` `runCoreDecision`, `types.ts` `Recommendation` | `engine.test.ts` (10 scenarios + 3 metamorphic) | TESTED | Rule-based; never emits HOLD, WAIT, SELL, ADD, HARVEST; fees always 0; `confidence` always `not_applicable`; `deltaCeSeEur` heuristic |
| Full candidate set, "do nothing" compared | `Candidate` list, `alternativesRejected` | — | **MISSING** as claimed | DO_NOTHING / KEEP_CASH / PARK_DEFENSIVE are free text with delta 0; no per-candidate fees, ES/CVaR, forecast distribution |
| No sale on unknown tax → REVIEW | `saleRecommendation`, `tax-estimator.ts` | `tax-estimator.test.ts` | TESTED | — |
| Abstains on unclassified/unvalued lines | `allocationBlocker` | engine test | TESTED | `OUT_OF_DISTRIBUTION`, `MODEL_DISAGREEMENT`, `REGIME_BREAK` declared, never emitted |
| Dated French tax engine | `tax/rules.ts` `FRENCH_TAX_RULES_2026`, `resolveRule`, `sale-estimate.ts` | `rules.test.ts`, `sale-estimate.test.ts`, … | TESTED | No proposed/voted/enacted/effective stage on code rules |
| Regulatory status, stale → unknown | `regulatory/evaluate.ts` | `evaluate.test.ts` | TESTED | — |
| Account routing | `routeClass` | engine tests | TESTED | Only PEA, assurance-vie, CTO targets; PER and PEA-PME never routed |
| Hash-chained episodes | `db/decision/repository.ts` `computeEpisodeHash`, `verifyEpisodeRows` | DB + API integration tests | TESTED | — |
| Reconciliation with ledger trades | `intelligence/reconciliation.ts` (±25 %) | `reconciliation.test.ts`, integration | TESTED | — |

## 5. Forecasts, evaluation, learning

| Claim | Code evidence | Test evidence | Status | Gap |
|---|---|---|---|---|
| Forecast/model/trial registries | `db/schema/research.ts` | `research/repository.integration.test.ts` | TESTED | — |
| Reference vs challenger with CRPS and e-process | `forecast/household-flows.ts`, `evaluation/sequential.ts` `createEProcess` | `household-flows.test.ts`, `sequential.test.ts` | TESTED | Household outflows only; pre-registered `minEffect` not in H0 |
| Market forecasts | — | — | **MISSING** | No instrument return distribution, no P(r>0), no market model |
| Proper scores and calibration | `evaluation/scoring.ts` (CRPS, Brier, log, pinball, QLIKE), `calibration.ts` (PIT, CORP, isotonic) | `scoring.test.ts`, `calibration.test.ts` | TESTED (library) | PIT, CORP, CUSUM, e-BH, canary, bootstrap have no caller |
| Deflated Sharpe Ratio | `evaluation/backtest-stats.ts` `deflatedSharpeRatio` | reproduces Bailey & López de Prado (2014) | TESTED, unused | — |
| PBO (CSCV) | — | fixture literal only | **MISSING** | — |
| Counterfactuals | `decision/counterfactual.ts` (do nothing vs followed, 30 d) | `counterfactual.test.ts`, integration | TESTED | Market effect only: no tax, fees, cash yield; only two arms |
| Regime engine, backtester, cost model | legacy trading lab only (`quant-service` close-price loop) | quant-service tests | EXISTS (legacy, signal-bar fills) | Nothing wired to decisions; no PIT backtester; cost model only `simulateFill` 5 bps |
| Shadow lab (Brier) | `apps/api/.../intelligence/lab.ts` | integration | TESTED | — |

## 6. Graph

| Claim | Code evidence | Test evidence | Status | Gap |
|---|---|---|---|---|
| Append-only assertion journal | `schema/graph.ts`, migration 0042 | research integration | TESTED | No `known_to`, `available_at`, `extractor_version`, evidence span on assertions |
| Household journal after each decision | `create-intelligence-use-cases.ts` `syncGraphJournal`, `graph-journal.ts` | `graph-journal.test.ts` | TESTED | 8 node types, 8 predicates: household only, no world model |
| Neo4j projection, resumable, rebuild, verify | `db/src/graph-projection/projector.ts`, `scripts/graph-projection.ts` | `projection.integration.test.ts` | TESTED locally | Needs Neo4j: **not in CI** |
| As-known-at reads | `graph-projection/queries.ts`, `model.ts` `isKnownAt` | integration | TESTED locally | `available_at` not applied |
| Research partition, quarantine, promotion, retraction | type values only | — | **MISSING** | No writer, no promotion rules, no retraction cascade |
| GraphRAG / retrieval router / gold set | knowledge-service hybrid query (legacy, off in prod) | knowledge-service tests (25) | EXISTS (legacy) | Not used by decisions; no gold-set evaluation |
| Bake-off | `scripts/graph-bakeoff/*` | — | EXISTS | Not in CI; compose image `neo4j:5-community` not pinned to 5.26, heap default 1024m not 512m |

## 7. Product, notifications, LLM, execution

| Claim | Code evidence | Test evidence | Status | Gap |
|---|---|---|---|---|
| Decision-first Investments page | `routes/_app/investissements/index.tsx`, `components/investments/*` | `-investissements.test.tsx`, E2E demo | TESTED | No horizon, no evidence level, no forecast, no candidate comparison |
| Flash budget 4/month, cooldown, quiet hours | `intelligence/flash-policy.ts` `decideFlash` | route test lists demo history only | EXISTS | Budget/cooldown/quiet-hours logic **untested** |
| Monthly report | `intelligence/monthly-report.ts` | 2 tests (month selection) | EXISTS | Content untested |
| Guarded narrative, grounded chat | `narrative.ts` `verifyNarrative`, `decision-chat-grounding.ts` | 2 + 10 tests | TESTED | — |
| LLM cost tracking | `packages/ai` `ai_model_usage`, budget policy | ai tests | TESTED | No ModelRouter, no extraction cache by document hash |
| Simulation: kill switch, breaker, approval bound to order hash, single fill | `automation/simulation.ts`, `create-simulation-use-cases.ts`, `schema/execution.ts` (CHECK environment='simulation') | `simulation.test.ts`, `simulation.integration.test.ts` | TESTED | No broker interface, no paper adapter, no fault-injection suite |

## 8. CI reality

`.github/workflows/ci.yml` runs on push/PR to `main` only; the `database` job runs `packages/db` tests on PostgreSQL. **Not in CI**: API and worker integration tests (ledger double write, backfill, registers, decision cycle, simulation), every Neo4j test, `scripts/db-backup.test.ts`, `scripts/exports/*.test.ts`, the graph bake-off, any look-ahead canary.

## 9. Consequences for AlphaFabric

1. Keep: the PIT ledger core, the hash-chained episodes, the Wealth Core rules, the tax engine, the regulatory registers, the evaluation library (scores, e-process, DSR), the simulation chain, the Neo4j projection.
2. Fix first (cheap, real defects): Discord privacy regex; Flash policy tests; CSP; CI gates for API/worker integration and Neo4j; look-ahead canaries.
3. Build (absent today): market data plane with bitemporal prices/FX/macro vintages; world ontology with a claim pipeline; market Forecast Engine with M0 and challengers; regime engine; PIT backtester with explicit costs; PBO; full CandidateSet with scenario utility, fees and CVaR; counterfactual portfolio set; attribution; paper-ready broker boundary; Scenario Hypercube experiment.
