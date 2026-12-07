//! Input/output contracts, mirrored field for field from the TypeScript
//! `ScenarioCubeInput` / `ScenarioCubeResult` (camelCase JSON).

use serde::{Deserialize, Serialize};

pub const SCENARIO_CUBE_VERSION: &str = "scenario-cube/1";
/// Utility floor as a fraction of the initial wealth.
pub const WEALTH_FLOOR_FRACTION: f64 = 1e-9;
/// CVaR95 averages the worst ⌊S / 20⌋ outcomes (at least one).
pub const CVAR_TAIL_DIVISOR: usize = 20;
/// Largest relative risk aversion accepted.
pub const MAX_RELATIVE_RISK_AVERSION: f64 = 50.0;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Horizon {
    pub years: f64,
    #[serde(default)]
    pub label: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub liquidation_tax_rate: f64,
    pub cash_yield: Vec<f64>,
    pub loss_offset: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Position {
    pub account: usize,
    pub instrument: usize,
    pub value_eur: f64,
    pub cost_basis_eur: f64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    pub label: String,
    pub positions: Vec<Position>,
    pub cash_eur: Vec<f64>,
    pub immediate_cost_eur: f64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Utility {
    pub relative_risk_aversion: f64,
    pub initial_wealth_eur: f64,
    #[serde(default)]
    pub goal_threshold_eur: Option<Vec<f64>>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CubeInput {
    pub instrument_count: usize,
    pub horizons: Vec<Horizon>,
    pub scenario_count: usize,
    /// Contiguous `[s][h][i]`; may instead be loaded from `returns_file` by the CLI.
    #[serde(default)]
    pub returns: Vec<f64>,
    /// Raw little-endian f64 file with the same layout (large benchmark cubes).
    #[serde(default)]
    pub returns_file: Option<String>,
    pub accounts: Vec<Account>,
    pub candidates: Vec<Candidate>,
    pub utility: Utility,
    pub baseline_index: usize,
    /// Optional exact hard-safety section (integers in cents, as strings).
    #[serde(default)]
    pub safety: Option<crate::safety::SafetyInput>,
}

/// Every metric vector has length C·H, indexed c·H + h.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CubeResult {
    pub version: String,
    pub scenario_count: usize,
    pub horizon_count: usize,
    pub candidate_count: usize,
    pub tail_count: usize,
    pub baseline_index: usize,
    pub labels: Vec<String>,
    pub mean_wealth_eur: Vec<f64>,
    pub stdev_wealth_eur: Vec<f64>,
    pub certainty_equivalent_eur: Vec<f64>,
    pub ce_std_err_eur: Vec<f64>,
    pub ce_annualized_return: Vec<f64>,
    pub cvar95_eur: Vec<f64>,
    pub prob_below_initial: Vec<f64>,
    pub prob_below_goal: Option<Vec<f64>>,
    pub delta_ce_eur: Vec<f64>,
    pub delta_ce_std_err_eur: Vec<f64>,
    pub clamped_count: Vec<u32>,
    pub total_clamped_count: u64,
}

impl CubeResult {
    /// True when every float of both results has the same bit pattern.
    pub fn bit_identical(&self, other: &CubeResult) -> bool {
        fn same(a: &[f64], b: &[f64]) -> bool {
            a.len() == b.len() && a.iter().zip(b).all(|(x, y)| x.to_bits() == y.to_bits())
        }
        let goal = match (&self.prob_below_goal, &other.prob_below_goal) {
            (Some(a), Some(b)) => same(a, b),
            (None, None) => true,
            _ => false,
        };
        goal && self.labels == other.labels
            && self.clamped_count == other.clamped_count
            && self.tail_count == other.tail_count
            && same(&self.mean_wealth_eur, &other.mean_wealth_eur)
            && same(&self.stdev_wealth_eur, &other.stdev_wealth_eur)
            && same(
                &self.certainty_equivalent_eur,
                &other.certainty_equivalent_eur,
            )
            && same(&self.ce_std_err_eur, &other.ce_std_err_eur)
            && same(&self.ce_annualized_return, &other.ce_annualized_return)
            && same(&self.cvar95_eur, &other.cvar95_eur)
            && same(&self.prob_below_initial, &other.prob_below_initial)
            && same(&self.delta_ce_eur, &other.delta_ce_eur)
            && same(&self.delta_ce_std_err_eur, &other.delta_ce_std_err_eur)
    }
}

fn finite_at_least(value: f64, minimum: f64) -> bool {
    value >= minimum && value < f64::INFINITY
}

/// Same rules as the TypeScript `validate`; errors are human-readable strings.
pub fn validate(input: &CubeInput) -> Result<(), String> {
    let n = input.instrument_count;
    let s = input.scenario_count;
    let h = input.horizons.len();
    if n == 0 {
        return Err("instrumentCount must be a positive integer.".into());
    }
    if s == 0 {
        return Err("scenarioCount must be a positive integer.".into());
    }
    if h == 0 {
        return Err("at least one horizon is required.".into());
    }
    if input
        .horizons
        .iter()
        .any(|horizon| !(horizon.years > 0.0 && horizon.years < f64::INFINITY))
    {
        return Err("horizon years must be finite and positive.".into());
    }
    let expected = s
        .checked_mul(h)
        .and_then(|value| value.checked_mul(n))
        .ok_or("cube size overflows usize.")?;
    if input.returns.len() != expected {
        return Err(format!(
            "returns must hold S·H·N = {expected} values (received {}).",
            input.returns.len()
        ));
    }
    if input
        .returns
        .iter()
        .any(|value| !finite_at_least(*value, -1.0))
    {
        return Err("returns must be finite and ≥ −1.".into());
    }
    if input.accounts.is_empty() {
        return Err("at least one account is required.".into());
    }
    for account in &input.accounts {
        let rate = account.liquidation_tax_rate;
        if !(0.0..=1.0).contains(&rate) {
            return Err("liquidationTaxRate must lie in [0, 1].".into());
        }
        if account.cash_yield.len() != h {
            return Err("cashYield needs one value per horizon.".into());
        }
        if account
            .cash_yield
            .iter()
            .any(|value| !(*value > -1.0 && *value < f64::INFINITY))
        {
            return Err("cashYield must be finite and > −1.".into());
        }
    }
    if input.candidates.is_empty() {
        return Err("at least one candidate is required.".into());
    }
    let a = input.accounts.len();
    for candidate in &input.candidates {
        let label = &candidate.label;
        if candidate.cash_eur.len() != a {
            return Err(format!("{label}: cashEur needs one value per account."));
        }
        if candidate
            .cash_eur
            .iter()
            .any(|cash| !finite_at_least(*cash, 0.0))
        {
            return Err(format!("{label}: cash must be finite and ≥ 0."));
        }
        if !finite_at_least(candidate.immediate_cost_eur, 0.0) {
            return Err(format!("{label}: immediateCostEur must be finite and ≥ 0."));
        }
        for position in &candidate.positions {
            if position.account >= a {
                return Err(format!("{label}: position account out of range."));
            }
            if position.instrument >= n {
                return Err(format!("{label}: position instrument out of range."));
            }
            if !finite_at_least(position.value_eur, 0.0) {
                return Err(format!("{label}: position value must be finite and ≥ 0."));
            }
            if !finite_at_least(position.cost_basis_eur, 0.0) {
                return Err(format!(
                    "{label}: position cost basis must be finite and ≥ 0."
                ));
            }
        }
    }
    let gamma = input.utility.relative_risk_aversion;
    if !(0.0..=MAX_RELATIVE_RISK_AVERSION).contains(&gamma) {
        return Err(format!(
            "relativeRiskAversion must lie in [0, {MAX_RELATIVE_RISK_AVERSION}]."
        ));
    }
    let w0 = input.utility.initial_wealth_eur;
    if !(w0 > 0.0 && w0 < f64::INFINITY) {
        return Err("initialWealthEur must be finite and positive.".into());
    }
    if let Some(goal) = &input.utility.goal_threshold_eur {
        if goal.len() != h {
            return Err("goalThresholdEur needs one value per horizon.".into());
        }
        if goal.iter().any(|value| !value.is_finite()) {
            return Err("goalThresholdEur must be finite.".into());
        }
    }
    if input.baseline_index >= input.candidates.len() {
        return Err("baselineIndex out of range.".into());
    }
    Ok(())
}
