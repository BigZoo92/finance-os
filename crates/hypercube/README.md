# Scenario Hypercube (`crates/hypercube`)

**Status: EXPERIMENTAL.** Not on the decision path. The production reference is the TypeScript evaluator
[`scenario-cube.ts`](../../packages/finance-engine/src/decision/meta/scenario-cube.ts); this crate must reproduce it and
only earns a place on the critical path by winning a pre-registered latency benchmark (alphafabric AF-09). The GPU is
never a source of truth; the CPU reference is the oracle.

## Purpose

The decision engine (AF-06) scores a whole CandidateSet (DO_NOTHING, KEEP_CASH, amount ladders, alternative wrappers…)
on one shared cube of joint scenarios: candidates × scenarios × horizons. Per candidate, scenario and horizon:

```
terminal_p = valueEur_p · (1 + r[s][h][instrument_p])
gain_a     = Σ_p (terminal_p − costBasis_p)⁺            (no loss offset)
           = max(0, Σ_p (terminal_p − costBasis_p))     (loss offset)
account_a  = Σ_p terminal_p + cash_a · (1 + cashYield_a[h]) − rate_a · gain_a
W          = Σ_a account_a − immediateCostEur
```

Outputs per (candidate, horizon): mean and stdev of W, CRRA certainty equivalent CE = W0·U⁻¹(mean U(W/W0)) with its
delta-method standard error, annualised CE return, CVaR95 of W − W0 (mean of the worst ⌊S/20⌋, at least 1),
P(W < W0), P(W < goal), ΔCE versus a baseline candidate with a paired standard error, and the count of scenarios whose
wealth was clamped to the utility floor 1e-9·W0 (ruin under γ ≥ 1 is explicit, never −∞).

Determinism contract (identical in both languages): positions summed left to right in input order, accounts in index
order; every reduction over scenarios in index order with Kahan–Babuška–Neumaier compensated summation; the CVaR tail
summed in ascending order; each candidate reduced on its own. CE uses an exact, overflow-free reformulation:
`CE = W0·exp(l* + log1p(mean expm1(p·(l − l*)))/p)` with p = 1 − γ, l = ln x, l* = max l (p > 0) or min l (p < 0),
which is continuous at γ = 1 (log utility) without cancellation.

## The four lanes

| Lane | What | Where | Rule |
|---|---|---|---|
| HARD SAFETY | Exact checks in i128 cents: Σ buys + fees ≤ settled cash per account (sale proceeds not counted), no negative position (holding + buys − sells ≥ 0), gross buys ≤ capital envelope, malformed amounts and overflow are violations | [`src/safety.rs`](src/safety.rs) | Integers only. Amounts travel as canonical decimal strings; `#![deny(clippy::float_arithmetic, clippy::float_cmp, clippy::cast_precision_loss, clippy::as_conversions)]` makes a float in this module a lint error (verified by a probe). |
| SCENARIO ENGINE | CPU reference → Rayon → GPU only after a benchmark | [`src/reference.rs`](src/reference.rs), [`src/parallel.rs`](src/parallel.rs) | `reference` is the single-threaded oracle; `parallel` distributes candidates with Rayon but reduces each candidate with the same sequential kernel, so it is bit-identical for any thread count. GPU: rejected for now (see below). |
| DIFFERENTIABLE ADVISOR GRAPH | Revealed-preference estimator of γ and loss aversion λ (multinomial logit over CEs, MAP with L2 prior toward the declared profile, analytic gradients, BHHH-preconditioned projected ascent, bounds) | [`preference-learning.ts`](../../packages/finance-engine/src/decision/meta/preference-learning.ts) | Only continuous utility parameters are trainable. Tax rules, regulatory rules, accounting invariants, hard limits, kill switches and eligibility are not inputs, so no gradient reaches them; extra keys are refused at runtime and by the type. Below 30 choices the declared profile is returned unchanged. |
| EXPLANATION / AUDIT | Structured, replayable outputs | CLI JSON, `ScenarioCubeResult` | Same input (and seed for the generator) → bit-identical output. Results carry the contract version `scenario-cube/1`, labels, every metric, clamp counts, timings and safety verdicts with violation codes; the estimator reports declared vs learned parameters, status, iterations, convergence and Laplace standard errors. |

## Equivalence (TypeScript oracle vs Rust)

`bun scripts/hypercube/equivalence.ts --cases 200`: 200 seeded random workloads (N 1–12, H 1–4, S 1–4 000 including the
1/2/19/20/21 edge cases, A 1–4, C 1–30, γ ∈ {0, 0.3, 1, 1 − 1e-12, 1 + 1e-9, 2, 3.7, 8, 25, 50}, goals, ruinous candidates,
indefinite correlation matrices) plus one household cube (C 200, S 10 000, N 40): 13.7 M cells, 8 652 values per output
field. Result on the benchmark machine: **every output bit-identical** between TypeScript (Bun/JavaScriptCore) and Rust
(max relative |Δ| = 0, required ≤ 1e-9; the platform `ln/exp/expm1/log1p` agree here). Rust `parallel` is bit-identical to
`reference` in every case and for 1, 2, 3 and 8 threads (unit test). The raw returns-file path gives the same bits as
inline JSON, both engines reject the same malformed input, and the `runHypercube` wrapper falls back to TypeScript when
the binary is absent, exits non-zero or prints garbage. A mutation (CE × (1 + 2e-9) in TypeScript) is caught.

## Benchmark and decisions

Full table and method: [`BENCHMARK.md`](BENCHMARK.md). Apple M3 (4P + 4E), 8 GiB, median of 5:

| C × S (H = 3, N = 40) | TypeScript | Rust reference | Rust parallel | Rust CLI end to end |
|---|---:|---:|---:|---:|
| 200 × 10 000 (household) | 317 ms | 170 ms | 38 ms | 51 ms |
| 2 000 × 10 000 | 3 116 ms | 1 680 ms | 386 ms | 404 ms |
| 2 000 × 100 000 | 36 559 ms | 18 033 ms | 4 166 ms | 4 391 ms |

**GPU (wgpu/WGSL): rejected for now, deferred.** The pre-registered rule was to build it only if the CPU parallel time of
the household workload exceeds ~1 s; it is 38 ms (26× below), and TypeScript alone is 317 ms. No wgpu code was written.
A GPU backend would also need f64 (WGSL has none), a reduction order that preserves bit-identity, and host↔device
transfers per run. Re-open only for a pre-registered workload whose CPU parallel time exceeds 1 s (today only the
2 000 × 100 000 cell does: 4.2 s).

**Rust on the decision path: not adopted (stays EXPERIMENTAL).** At the household size it saves ≈ 266 ms per decision
run (317 ms → 51 ms end to end). That gain does not pay for its operating cost: a second toolchain in CI and in the
Docker image, a per-architecture binary, a subprocess + JSON boundary on the decision path, and a second implementation
held in bit-lockstep by a mandatory equivalence gate. Pre-registered re-open criterion: the production TypeScript time
of the realistic CandidateSet exceeds 1 s (e.g. ladders growing to C ≈ 2 000 at S = 10 000: TypeScript 3.1 s vs Rust
parallel 0.39 s); Rust parallel is then the next step, before any GPU.

## Running

```sh
cargo test --release --manifest-path crates/hypercube/Cargo.toml          # unit tests (kernel, Rayon bit-identity, safety)
cargo clippy --all-targets --manifest-path crates/hypercube/Cargo.toml    # enforces the integer-only safety module
cargo build --release --manifest-path crates/hypercube/Cargo.toml
bun scripts/hypercube/equivalence.ts [--cases 200]
HYPERCUBE_RUSTC="$(rustc --version)" bun scripts/hypercube/bench.ts      # rewrites BENCHMARK.md (≈ 10 min)
```

CLI: `hypercube [--mode reference|parallel|both] [--input PATH|-] [--output PATH|-] [--repeat N] [--threads N]`. The
input is the camelCase JSON of `ScenarioCubeInput` (`returns` inline, or `returnsFile`: raw little-endian f64 in
`[s][h][i]` order) plus an optional `safety` section (`availableCashCents`, `capitalEnvelopeCents`, `holdingsBefore`,
`candidates[].orders[]` with `side` `BUY`/`SELL`, `amountCents`, `feeCents`, all integer strings). Errors go to stderr as
`{"error": …}` with exit code 2. Dependencies: `rayon`, `serde`, `serde_json` (`float_roundtrip`, so parsed f64 are exact).

## Limitations

- Bit-identity with TypeScript is measured on macOS/arm64, where Bun and Rust share the system libm; on another
  platform transcendental functions may differ by an ulp (still far inside 1e-9). Wealth, mean, stdev, CVaR and
  probabilities use only +, −, ×, ÷, √ and are bit-identical by construction.
- The benchmark machine was not isolated (other work ran concurrently); medians of 5 damp but do not remove that noise.
  RSS includes the Bun runtime for TypeScript.
- The cube's utility is CRRA only; the estimator's loss aversion λ is not yet consumed by the cube.
- The preference estimator is validated on synthetic choices from a correctly specified logit with known β; real owner
  choices are scarce, noisy and β is unknown, so its output stays advisory and gated by `minChoices`.
- The safety lane checks one candidate's orders against settled cash and holdings in cents; it does not model
  settlement dates, FX, partial fills or wrapper caps (those stay in the TypeScript Wealth Core).
