//! Scenario Hypercube — EXPERIMENTAL (AlphaFabric AF-09).
//!
//! Scores a CandidateSet on a shared scenario cube (candidates × scenarios ×
//! horizons) exactly like `packages/finance-engine/src/decision/meta/scenario-cube.ts`,
//! which stays the production reference. This crate must reproduce it within
//! 1e-9 relative and only earns a place on the decision path by winning a
//! pre-registered latency benchmark (see `BENCHMARK.md`).
//!
//! Lanes:
//! - [`reference`]: single-threaded f64 oracle with a fixed summation order;
//! - [`parallel`]: Rayon over candidates, bit-identical to the reference
//!   because each candidate is reduced sequentially by the same kernel;
//! - [`safety`]: exact hard checks in i128 cents, integers only.

#![forbid(unsafe_code)]

pub mod model;
pub mod parallel;
pub mod reference;
pub mod safety;

pub use model::{
    Account, CVAR_TAIL_DIVISOR, Candidate, CubeInput, CubeResult, Horizon,
    MAX_RELATIVE_RISK_AVERSION, Position, SCENARIO_CUBE_VERSION, Utility, WEALTH_FLOOR_FRACTION,
    validate,
};
