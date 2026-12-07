# AlphaFabric — design

> 2026-10-21, branch `alphafabric/v1`. Builds on `intelligence/v1` (see `00_CLAIM_MATRIX.md`); does not restart it. Status vocabulary: EXISTS, TESTED, PRODUCTION-VERIFIED, PROSPECTIVELY-VALIDATED (never merged). Live trading stays closed without a new, distinct, written authorization.

## 1. North star and honesty rule

Maximise the household's long-run after-tax, after-fee, risk-adjusted wealth (certainty equivalent), and search for an edge without inventing one. The normal end state of the software build is:

```
ALPHA ENGINE OPERATIONAL · EVIDENCE COLLECTION ACTIVE · NO ALPHA DEMONSTRATED YET
```

A backtest or a simulation is never presented as prospective evidence.

## 2. Four layers, no short-circuit

```mermaid
flowchart LR
  subgraph WM[WORLD MODEL]
    LED[(PIT ledger<br/>PostgreSQL, truth)]
    MKT[(Market data plane<br/>bitemporal bars, FX, rates, macro vintages)]
    KG[(Temporal KG<br/>journal in PG, Neo4j projection)]
  end
  subgraph FE[FORECAST ENGINE]
    PANEL[Point-in-time panel<br/>cutoff-enforcing]
    M0[M0 reference]
    CH[Challengers]
    REG[Regime engine]
    AGG[Meta-model<br/>promoted only]
  end
  subgraph DE[DECISION ENGINE]
    WC[Wealth Core<br/>deterministic rules]
    CS[CandidateSet]
    SC[Scenario utility<br/>after tax, fees, CVaR]
    SEL[Selection vs DO_NOTHING]
  end
  subgraph EI[EXECUTION INTENT]
    INT[Immutable intent]
    SIM[Simulation broker]
    PAP[IBKR paper adapter<br/>disabled without authorization]
  end
  LED --> PANEL
  MKT --> PANEL
  KG --> PANEL
  PANEL --> M0 & CH & REG
  M0 & CH --> AGG
  REG --> AGG
  AGG --> CS
  WC --> CS
  CS --> SC --> SEL --> EP[(DecisionEpisode v2)]
  EP --> INT --> SIM
  INT -.-> PAP
  EP --> EVAL[Evaluation: scoring, calibration, e-process, DSR, PBO, MCS]
  EVAL --> GOV[Champion/challenger governance]
  GOV --> AGG
```

Rules enforced in code:
- An event (KG claim) is not a forecast: only a forecaster reading a `PointInTimePanel` produces a `MarketForecast`.
- A forecast is not a decision: forecasts enter the decision engine only as `AggregatedForecast` objects whose alpha tilt is multiplied by the family's evidence weight (0 until promotion).
- A decision is not an order: an `ExecutionIntent` is created only from a stored episode's selected action, is immutable, and needs an approval bound to its canonical hash.

## 3. Module layout

| Layer | Module | Kind |
|---|---|---|
| World | `packages/db/src/schema/market-data.ts`, `packages/db/src/market-data/*` | bitemporal tables, as-of reads |
| World | `packages/market-data` (new) | provider adapters: fetch, parse, normalise, provenance, licence |
| World | `packages/db/src/schema/knowledge.ts`, `packages/db/src/knowledge/*` | world KG journal extensions: entities, evidence, claims, dependencies |
| World | `packages/finance-engine/src/knowledge/*` | ontology, resolution, contradiction, promotion rules, retrieval router (pure) |
| Forecast | `packages/finance-engine/src/market/*` | PIT panel, total return, calendars, cost model (pure) |
| Forecast | `packages/finance-engine/src/forecast/market/*` | distribution type, M0, challengers, meta-model (pure) |
| Forecast | `packages/finance-engine/src/regime/*` | regime features, HMM, OOD (pure) |
| Evaluation | `packages/finance-engine/src/evaluation/*` (extended), `src/backtest/*` | PBO, MCS, stationary bootstrap, effective N, walk-forward, leakage canaries |
| Decision | `packages/finance-engine/src/decision/meta/*` | candidate set, scenarios, utility, account selection, sizing |
| Decision | `packages/finance-engine/src/attribution/*` | outcome/forecast attribution, computed postmortems |
| Execution | `packages/broker` (new) | broker interface, paper guard, IBKR paper adapter, fake gateway |
| Experiment | `crates/hypercube` (new, Rust) | Scenario Hypercube CPU reference, Rayon, benchmark |
| Runtime | `apps/worker`, `apps/api`, `apps/web` | jobs, endpoints, Investments and Performance pages |

## 4. Decision records

Each significant choice: problem, existing files, simpler alternative considered, evidence, operating cost, rollback.

### AF-01 — Forecast Engine in TypeScript inside `finance-engine`
- **Problem**: no market forecast exists (`00_CLAIM_MATRIX.md` §5).
- **Existing**: `finance-engine/src/evaluation/*` (scores, e-process, DSR) is TypeScript and pure; the worker and API are TypeScript; `apps/quant-service` (Python, numpy/pandas only) serves the legacy trading lab.
- **Simpler alternative**: put models in `quant-service`. Rejected: adds an HTTP hop and a second runtime on the decision path, and the blueprint (D-04) already plans to merge that service away. The models needed (EWMA, GARCH(1,1), HAR, ridge, small gradient boosting, HMM) are small numerical routines over ≤ 10⁵ points.
- **Evidence**: unit tests per model, numerical reference values, benchmark of a full universe forecast run (target < 2 s for 60 instruments × 3 horizons).
- **Cost**: none at runtime beyond the worker; code size.
- **Rollback**: `FORECASTS_ENABLED=false`; decisions then use the Wealth Core alone (tilt is 0 anyway until promotion).

### AF-02 — Bitemporal market tables, PIT total return rebuilt from raw closes and events
- **Problem**: `ledger_price`/`ledger_fx_rate` are never written; `market_ohlcv_bar` is upserted (history overwritten) and provider adjusted closes are rescaled retroactively when a dividend occurs, which is look-ahead.
- **Existing**: `schema/ledger.ts` (`ledgerPrice`, `ledgerFxRate`, `ledgerCorporateAction`), `schema/markets.ts` (`marketOhlcvBar`).
- **Simpler alternative**: store provider adjusted closes. Rejected: leaks future dividends into past levels. Accepted compromise: store raw (split-basis) closes plus dividend/split events with their own `available_at`, and rebuild total return as known at the cutoff; prefer accumulating UCITS ETFs.
- **Evidence**: leakage canary injects a future dividend and a future split; forecasts and backtest outputs must be byte-identical.
- **Cost**: ~1.5 M daily rows for 60 instruments × 25 years; indexed by `(instrument_id, session_date)`.
- **Rollback**: tables are additive; readers fall back to the ledger.

### AF-03 — Free public providers first, with a requirements matrix
- **Problem**: decisions need total-return prices, FX, rates, macro vintages, crypto spot, filings; no paid licence is available in this environment.
- **Measured on 2026-10-21 from this environment**: reachable: ECB Data API (FX, €STR, euro-area yield curve), Yahoo chart API (EU ETFs since 2010, adjusted close, dividend/split events), Binance public market data (`data-api.binance.vision`), Kraken public OHLC, FRED graph CSV, SEC EDGAR, AMF, ESMA, CoinGecko. Stooq: 403. GDELT: 429. ALFRED vintages: timeout.
- **Choice**: ECB for FX and euro rates (authoritative, free, stable); Yahoo chart for listed ETFs/indices (licence: personal, non-redistributable; recorded as such); Binance public klines with Kraken cross-check for crypto; FRED for US macro (no vintage → `vintage_quality = assumed_lag`); SEC EDGAR for filings. A paid provider (EODHD) remains a configurable adapter if the free set fails quality checks.
- **Rollback**: each provider is an adapter behind the registry; disabling one marks its series stale, the panel then abstains.

### AF-04 — M0 reference = filtered historical simulation with a conservative mean
- **Problem**: a challenger must beat a hard baseline, not a straw man.
- **Choice**: horizon log-return distribution = (risk-free + shrunk long-run excess premium per asset class) + EWMA volatility (λ = 0.94, blended with long-run volatility) × bootstrapped standardised residuals (FHS, Barone-Adesi et al. 1999). The mean is close to the historical mean, which is hard to beat out of sample (Welch & Goyal 2008); volatility clustering is captured.
- **Rollback**: M0 is the permanent fallback; it is never removed.

### AF-05 — Meta-model: promoted models only, equal weights, quantile averaging
- **Problem**: combining models without evidence is overfitting.
- **Choice**: aggregate = M0 alone until a challenger is promoted; then equal-weight quantile averaging (Vincentisation; sharper than the linear pool, Lichtendahl et al. 2013) over promoted models. Stacking, BMA, online weights are challengers of the meta-model itself, scored like models. Weights by asset class/horizon/regime require their own pre-registered evidence. No weight ever changes because of the last trades.

### AF-06 — Decision = full CandidateSet scored by Monte Carlo utility, Wealth Core as hard constraints
- **Problem**: `runCoreDecision` is rule-based; "do nothing" is free text with delta 0; fees are 0; no CVaR.
- **Existing**: `decision/engine.ts` (`runCoreDecision`), `decision/types.ts`, `decision/tax-estimator.ts`.
- **Choice**: keep `runCoreDecision` as the Wealth Core (constraints, abstentions, regulatory exits, buffer). The meta engine builds primitives `(action, instrument, account, amount, timing)` including DO_NOTHING, KEEP_CASH, PARK_DEFENSIVE, every core recommendation, amount ladders, alternative wrappers, staged timing, HOLD/SELL/REDUCE per line; scores each on a shared scenario cube (joint returns from aggregated marginals and a Ledoit-Wolf Gaussian copula) after fees and taxes (realised now and deferred liability by wrapper): CRRA certainty equivalent, CVaR 95 %, P(loss), goal-shortfall probability. Selection: hard constraints first (rejection reason recorded), then ΔCE vs DO_NOTHING must exceed `max(minActionGainEur, k × MC standard error + model uncertainty)`.
- **Simpler alternative**: keep rules only. Rejected: cannot compare alternatives, cannot weigh cash against risk assets, cannot price fees.
- **Rollback**: `DECISION_META_ENGINE_ENABLED=false` publishes the Wealth Core output unchanged.

### AF-07 — Temporal KG: world partition, claims in quarantine, deterministic promotion
- **Problem**: the graph models only the household (8 node types); no claim/evidence/promotion/retraction.
- **Existing**: `schema/graph.ts` (`graph_episode`, `graph_assertion` with `partition`, `status`), `graph-projection/*` (Neo4j).
- **Choice**: keep the append-only journal and the Neo4j projection (bake-off decision stands until a new benchmark says otherwise); add partition `world`, entity registry with aliases, evidence spans, extractor version, confidence method, `available_at`, dependency edges for retraction cascades. LLM output enters `research` as `REPORTED_CLAIM`; promotion to `world` only by deterministic rules (authoritative source, or ≥ 2 independent groups without contradiction).
- **Rollback**: projection rebuild from the journal; new tables are additive.

### AF-08 — Paper-ready execution behind a typed environment and a written authorization
- **Problem**: no broker interface; live must be impossible by construction.
- **Choice**: `packages/broker` defines `BrokerAdapter<'simulation' | 'paper'>`; no `'live'` type exists. The IBKR adapter targets the Client Portal Gateway, refuses any account not matching the paper prefix (`DU…`), uses separate `IBKR_PAPER_*` variables, and its order submission requires a stored, owner-signed, unexpired paper authorization in addition to the kill switch being armed. The DB CHECK on `exec_intent.environment` allows `simulation` and `paper` only.
- **Rollback**: remove the authorization row or trip the kill switch.

### AF-09 — Scenario Hypercube in Rust, experimental until it wins
- **Problem**: candidate × scenario × horizon evaluation may become a latency bottleneck as candidates and scenarios grow.
- **Choice**: Rust CPU reference (f64, deterministic order) as oracle, Rayon parallel variant, exact i128-cent hard-safety checks; GPU (wgpu) only if the CPU benchmark shows a bottleneck worth it. Compared against the TypeScript implementation on identical inputs.
- **Rollback**: not on the critical path unless it wins a pre-registered latency/quality benchmark.

## 5. Evidence levels shown to the owner

| Level | Meaning | Effect on decisions |
|---|---|---|
| E0 NONE | no scored resolution | tilt 0 |
| E1 BACKTEST_ONLY | walk-forward backtest only | tilt 0, shown as research |
| E2 SHADOW | prospective forecasts accruing, gate not passed | tilt 0 |
| E3 PROMOTED | pre-registered gate passed prospectively | tilt ∝ shrunk weight, satellite only first |
| E4 DEMOTED | rolled back | tilt 0 |

## 6. What must remain true

- Same input, same output (all engines pure, seeded PRNG).
- Every historical query is cutoff-enforced; leakage canaries run in CI.
- Every trial is counted; failed backtests stay in the registry.
- No feature flag alone can turn paper into live.
