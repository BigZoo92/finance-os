//! Single-threaded oracle. Every operation mirrors the TypeScript evaluator in
//! the same order, so the two agree to the last bit wherever only +, −, ×, ÷
//! and √ are involved (wealth, mean, stdev, CVaR, probabilities); only the
//! transcendental functions (ln, exp, expm1, log1p) may differ by an ulp
//! between platform math libraries.
//!
//! Determinism contract (shared with TypeScript):
//! - positions are summed left to right in input order, accounts in index
//!   order, starting from +0;
//! - reductions over scenarios run in scenario index order with
//!   Kahan–Babuška–Neumaier compensated summation; the CVaR tail is summed in
//!   ascending order the same way;
//! - each candidate is reduced on its own (only ΔCE reads the baseline).

use crate::model::{
    CVAR_TAIL_DIVISOR, Candidate, CubeInput, CubeResult, SCENARIO_CUBE_VERSION,
    WEALTH_FLOOR_FRACTION, validate,
};

/// Kahan–Babuška–Neumaier accumulator (the result is `sum + compensation`).
#[derive(Debug, Clone, Copy, Default)]
pub struct Neumaier {
    sum: f64,
    compensation: f64,
}

impl Neumaier {
    #[inline(always)]
    pub fn add(&mut self, value: f64) {
        let next = self.sum + value;
        if self.sum.abs() >= value.abs() {
            self.compensation += (self.sum - next) + value;
        } else {
            self.compensation += (value - next) + self.sum;
        }
        self.sum = next;
    }

    #[inline(always)]
    pub fn total(&self) -> f64 {
        self.sum + self.compensation
    }
}

/// Shared, read-only evaluation context.
pub struct Context<'a> {
    pub n: usize,
    pub h: usize,
    pub s: usize,
    pub a: usize,
    pub returns: &'a [f64],
    pub tax_rate: Vec<f64>,
    pub loss_offset: Vec<bool>,
    pub years: Vec<f64>,
    pub w0: f64,
    pub floor: f64,
    /// p = 1 − γ.
    pub power: f64,
    pub goal: Option<Vec<f64>>,
    pub tail_count: usize,
}

impl<'a> Context<'a> {
    pub fn new(input: &'a CubeInput) -> Self {
        let w0 = input.utility.initial_wealth_eur;
        Context {
            n: input.instrument_count,
            h: input.horizons.len(),
            s: input.scenario_count,
            a: input.accounts.len(),
            returns: &input.returns,
            tax_rate: input
                .accounts
                .iter()
                .map(|account| account.liquidation_tax_rate)
                .collect(),
            loss_offset: input
                .accounts
                .iter()
                .map(|account| account.loss_offset)
                .collect(),
            years: input.horizons.iter().map(|horizon| horizon.years).collect(),
            w0,
            floor: WEALTH_FLOOR_FRACTION * w0,
            power: 1.0 - input.utility.relative_risk_aversion,
            goal: input.utility.goal_threshold_eur.clone(),
            tail_count: (input.scenario_count / CVAR_TAIL_DIVISOR).max(1),
        }
    }
}

/// Positions grouped by account (stable: per-account order = input order).
pub struct Prepared {
    instrument: Vec<usize>,
    value: Vec<f64>,
    cost: Vec<f64>,
    start: Vec<usize>,
    cash_terminal: Vec<f64>,
    immediate_cost: f64,
}

impl Prepared {
    pub fn new(candidate: &Candidate, input: &CubeInput) -> Self {
        let accounts = input.accounts.len();
        let horizons = input.horizons.len();
        let count = candidate.positions.len();
        let mut start = vec![0usize; accounts + 1];
        for position in &candidate.positions {
            start[position.account + 1] += 1;
        }
        for a in 0..accounts {
            start[a + 1] += start[a];
        }
        let mut cursor = start[..accounts].to_vec();
        let mut instrument = vec![0usize; count];
        let mut value = vec![0.0f64; count];
        let mut cost = vec![0.0f64; count];
        for position in &candidate.positions {
            let slot = cursor[position.account];
            cursor[position.account] += 1;
            instrument[slot] = position.instrument;
            value[slot] = position.value_eur;
            cost[slot] = position.cost_basis_eur;
        }
        let mut cash_terminal = vec![0.0f64; accounts * horizons];
        for (a, account) in input.accounts.iter().enumerate() {
            let cash = candidate.cash_eur[a];
            for h in 0..horizons {
                cash_terminal[a * horizons + h] = cash * (1.0 + account.cash_yield[h]);
            }
        }
        Prepared {
            instrument,
            value,
            cost,
            start,
            cash_terminal,
            immediate_cost: candidate.immediate_cost_eur,
        }
    }
}

/// Per-thread buffers.
pub struct Scratch {
    /// W at index h·S + s.
    pub wealth: Vec<f64>,
    centered: Vec<f64>,
    tail: Vec<f64>,
}

impl Scratch {
    pub fn new(context: &Context) -> Self {
        Scratch {
            wealth: vec![0.0; context.h * context.s],
            centered: vec![0.0; context.s],
            tail: vec![0.0; context.s],
        }
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Metrics {
    pub mean_wealth: f64,
    pub stdev_wealth: f64,
    pub ce: f64,
    pub ce_std_err: f64,
    pub annualized: f64,
    pub cvar: f64,
    pub prob_below_initial: f64,
    pub prob_below_goal: f64,
    pub delta_ce_std_err: f64,
    pub clamped: u32,
}

/// Fills `wealth` with W for every (s, h); loop order s → h for locality.
pub fn fill_wealth(context: &Context, candidate: &Prepared, wealth: &mut [f64]) {
    let (n, horizons, scenarios) = (context.n, context.h, context.s);
    let returns = context.returns;
    for s in 0..scenarios {
        for h in 0..horizons {
            let base = (s * horizons + h) * n;
            let row = &returns[base..base + n];
            let mut total = 0.0f64;
            for a in 0..context.a {
                let (lo, hi) = (candidate.start[a], candidate.start[a + 1]);
                let instruments = &candidate.instrument[lo..hi];
                let values = &candidate.value[lo..hi];
                let costs = &candidate.cost[lo..hi];
                let mut terminal = 0.0f64;
                let mut taxable = 0.0f64;
                if context.loss_offset[a] {
                    let mut gain = 0.0f64;
                    for ((&instrument, &value), &cost) in instruments.iter().zip(values).zip(costs)
                    {
                        let position = value * (1.0 + row[instrument]);
                        terminal += position;
                        gain += position - cost;
                    }
                    taxable = if gain > 0.0 { gain } else { 0.0 };
                } else {
                    for ((&instrument, &value), &cost) in instruments.iter().zip(values).zip(costs)
                    {
                        let position = value * (1.0 + row[instrument]);
                        terminal += position;
                        let gain = position - cost;
                        if gain > 0.0 {
                            taxable += gain;
                        }
                    }
                }
                total += terminal + candidate.cash_terminal[a * horizons + h]
                    - context.tax_rate[a] * taxable;
            }
            wealth[h * scenarios + s] = total - candidate.immediate_cost;
        }
    }
}

/// Reduces one candidate at horizon h (see the TypeScript `reduceHorizon`).
pub fn reduce_horizon(
    context: &Context,
    scratch: &mut Scratch,
    h: usize,
    baseline_psi: Option<&[f64]>,
    mut store_psi: Option<&mut [f64]>,
) -> Metrics {
    let count = context.s;
    let (w0, floor, power) = (context.w0, context.floor, context.power);
    let offset = h * count;
    let goal_value = context.goal.as_ref().map_or(f64::NAN, |goal| goal[h]);
    let Scratch {
        wealth,
        centered,
        tail,
    } = scratch;
    let wealth = &wealth[offset..offset + count];

    // Pass 1: mean wealth, probabilities, clamping, log ratios, tail values.
    let mut sum = Neumaier::default();
    let mut log_sum = Neumaier::default();
    let mut log_min = f64::INFINITY;
    let mut log_max = f64::NEG_INFINITY;
    let mut below_initial = 0usize;
    let mut below_goal = 0usize;
    let mut clamped = 0u32;
    for s in 0..count {
        let w = wealth[s];
        sum.add(w);
        if w < w0 {
            below_initial += 1;
        }
        if w < goal_value {
            below_goal += 1;
        }
        let mut clamped_wealth = w;
        if w < floor {
            clamped_wealth = floor;
            clamped += 1;
        }
        let l = (clamped_wealth / w0).ln();
        centered[s] = l;
        log_sum.add(l);
        if l < log_min {
            log_min = l;
        }
        if l > log_max {
            log_max = l;
        }
        tail[s] = w - w0;
    }
    let mean = sum.total() / count as f64;

    // Pass 2: dispersion.
    let mut squares = Neumaier::default();
    for &w in wealth {
        let deviation = w - mean;
        squares.add(deviation * deviation);
    }
    let stdev = if count > 1 {
        (squares.total() / (count - 1) as f64).sqrt()
    } else {
        0.0
    };

    // Pass 3: certainty equivalent.
    let (ce, center, factor);
    if power == 0.0 {
        center = log_sum.total() / count as f64;
        ce = w0 * center.exp();
        factor = ce;
    } else {
        let anchor = if power > 0.0 { log_max } else { log_min };
        let mut z_sum = Neumaier::default();
        for value in centered.iter_mut() {
            let z = (power * (*value - anchor)).exp_m1();
            *value = z;
            z_sum.add(z);
        }
        center = z_sum.total() / count as f64;
        ce = w0 * (anchor + center.ln_1p() / power).exp();
        factor = ce / (power * (1.0 + center));
    }

    // Pass 4: delta-method standard errors.
    let mut psi_squares = Neumaier::default();
    let mut paired_squares = Neumaier::default();
    for s in 0..count {
        let psi = factor * (centered[s] - center);
        if let Some(store) = store_psi.as_deref_mut() {
            store[offset + s] = psi;
        }
        psi_squares.add(psi * psi);
        if let Some(baseline) = baseline_psi {
            let difference = psi - baseline[offset + s];
            paired_squares.add(difference * difference);
        }
    }

    // CVaR: the `tail_count` smallest W − W0, summed in ascending order.
    let k = context.tail_count;
    let tail = &mut tail[..count];
    if k < count {
        tail.select_nth_unstable_by(k - 1, f64::total_cmp);
    }
    let worst = &mut tail[..k];
    worst.sort_unstable_by(f64::total_cmp);
    let mut tail_sum = Neumaier::default();
    for &value in worst.iter() {
        tail_sum.add(value);
    }

    let samples = count as f64;
    Metrics {
        mean_wealth: mean,
        stdev_wealth: stdev,
        ce,
        ce_std_err: if count > 1 {
            (psi_squares.total() / (count - 1) as f64 / samples).sqrt()
        } else {
            0.0
        },
        annualized: ((ce / w0).ln() / context.years[h]).exp_m1(),
        cvar: tail_sum.total() / k as f64,
        prob_below_initial: below_initial as f64 / samples,
        prob_below_goal: below_goal as f64 / samples,
        delta_ce_std_err: if baseline_psi.is_some() && count > 1 {
            (paired_squares.total() / (count - 1) as f64 / samples).sqrt()
        } else {
            0.0
        },
        clamped,
    }
}

/// Evaluates one candidate at every horizon.
pub fn evaluate_candidate(
    context: &Context,
    candidate: &Prepared,
    scratch: &mut Scratch,
    baseline_psi: Option<&[f64]>,
    mut store_psi: Option<&mut [f64]>,
) -> Vec<Metrics> {
    fill_wealth(context, candidate, &mut scratch.wealth);
    (0..context.h)
        .map(|h| reduce_horizon(context, scratch, h, baseline_psi, store_psi.as_deref_mut()))
        .collect()
}

/// The baseline goes first: its influence values pair every other ΔCE error.
pub fn evaluate_baseline(input: &CubeInput, context: &Context) -> (Vec<Metrics>, Vec<f64>) {
    let mut scratch = Scratch::new(context);
    let mut psi = vec![0.0; context.h * context.s];
    let prepared = Prepared::new(&input.candidates[input.baseline_index], input);
    let metrics = evaluate_candidate(context, &prepared, &mut scratch, None, Some(&mut psi));
    (metrics, psi)
}

/// Packs per-candidate metrics into the C·H result vectors.
pub fn assemble(input: &CubeInput, context: &Context, rows: &[Vec<Metrics>]) -> CubeResult {
    let horizons = context.h;
    let size = rows.len() * horizons;
    let baseline = &rows[input.baseline_index];
    let mut result = CubeResult {
        version: SCENARIO_CUBE_VERSION.to_string(),
        scenario_count: context.s,
        horizon_count: horizons,
        candidate_count: rows.len(),
        tail_count: context.tail_count,
        baseline_index: input.baseline_index,
        labels: input
            .candidates
            .iter()
            .map(|candidate| candidate.label.clone())
            .collect(),
        mean_wealth_eur: Vec::with_capacity(size),
        stdev_wealth_eur: Vec::with_capacity(size),
        certainty_equivalent_eur: Vec::with_capacity(size),
        ce_std_err_eur: Vec::with_capacity(size),
        ce_annualized_return: Vec::with_capacity(size),
        cvar95_eur: Vec::with_capacity(size),
        prob_below_initial: Vec::with_capacity(size),
        prob_below_goal: context.goal.as_ref().map(|_| Vec::with_capacity(size)),
        delta_ce_eur: Vec::with_capacity(size),
        delta_ce_std_err_eur: Vec::with_capacity(size),
        clamped_count: Vec::with_capacity(size),
        total_clamped_count: 0,
    };
    for row in rows {
        for (h, metrics) in row.iter().enumerate() {
            result.mean_wealth_eur.push(metrics.mean_wealth);
            result.stdev_wealth_eur.push(metrics.stdev_wealth);
            result.certainty_equivalent_eur.push(metrics.ce);
            result.ce_std_err_eur.push(metrics.ce_std_err);
            result.ce_annualized_return.push(metrics.annualized);
            result.cvar95_eur.push(metrics.cvar);
            result.prob_below_initial.push(metrics.prob_below_initial);
            if let Some(goal) = result.prob_below_goal.as_mut() {
                goal.push(metrics.prob_below_goal);
            }
            result.delta_ce_eur.push(metrics.ce - baseline[h].ce);
            result.delta_ce_std_err_eur.push(metrics.delta_ce_std_err);
            result.clamped_count.push(metrics.clamped);
            result.total_clamped_count += u64::from(metrics.clamped);
        }
    }
    result
}

/// Single-threaded evaluation: baseline first, then candidates in index order.
pub fn evaluate(input: &CubeInput) -> Result<CubeResult, String> {
    validate(input)?;
    let context = Context::new(input);
    let (baseline_metrics, baseline_psi) = evaluate_baseline(input, &context);
    let mut scratch = Scratch::new(&context);
    let rows: Vec<Vec<Metrics>> = input
        .candidates
        .iter()
        .enumerate()
        .map(|(c, candidate)| {
            if c == input.baseline_index {
                baseline_metrics.clone()
            } else {
                let prepared = Prepared::new(candidate, input);
                evaluate_candidate(&context, &prepared, &mut scratch, Some(&baseline_psi), None)
            }
        })
        .collect();
    Ok(assemble(input, &context, &rows))
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::model::{Account, Candidate, Horizon, Position, Utility};

    /// splitmix64: a tiny deterministic generator for test workloads.
    pub struct TestRng(u64);
    impl TestRng {
        pub fn new(seed: u64) -> Self {
            TestRng(seed)
        }
        pub fn next_u64(&mut self) -> u64 {
            self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
            let mut z = self.0;
            z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
            z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
            z ^ (z >> 31)
        }
        pub fn uniform(&mut self) -> f64 {
            (self.next_u64() >> 11) as f64 / (1u64 << 53) as f64
        }
        pub fn below(&mut self, n: usize) -> usize {
            (self.uniform() * n as f64) as usize
        }
    }

    pub fn random_input(seed: u64, candidates: usize, scenarios: usize) -> CubeInput {
        let mut rng = TestRng::new(seed);
        let (n, h, a) = (6, 3, 3);
        let returns = (0..scenarios * h * n)
            .map(|_| -0.6 + 1.4 * rng.uniform())
            .collect();
        let accounts = (0..a)
            .map(|index| Account {
                liquidation_tax_rate: [0.172, 0.3, 0.0][index],
                cash_yield: vec![0.01, 0.03, 0.06],
                loss_offset: index != 1,
            })
            .collect();
        let candidates = (0..candidates)
            .map(|c| Candidate {
                label: format!("C{c}"),
                positions: (0..rng.below(8))
                    .map(|_| Position {
                        account: rng.below(a),
                        instrument: rng.below(n),
                        value_eur: 5_000.0 * rng.uniform(),
                        cost_basis_eur: 5_000.0 * rng.uniform(),
                    })
                    .collect(),
                cash_eur: (0..a).map(|_| 2_000.0 * rng.uniform()).collect(),
                immediate_cost_eur: if c % 7 == 6 {
                    40_000.0
                } else {
                    30.0 * rng.uniform()
                },
            })
            .collect();
        CubeInput {
            instrument_count: n,
            horizons: vec![
                Horizon {
                    years: 1.0 / 12.0,
                    label: None,
                },
                Horizon {
                    years: 1.0,
                    label: None,
                },
                Horizon {
                    years: 5.0,
                    label: None,
                },
            ],
            scenario_count: scenarios,
            returns,
            returns_file: None,
            accounts,
            candidates,
            utility: Utility {
                relative_risk_aversion: 3.0,
                initial_wealth_eur: 20_000.0,
                goal_threshold_eur: Some(vec![15_000.0; 3]),
            },
            baseline_index: 0,
            safety: None,
        }
    }

    fn close(a: f64, b: f64, tolerance: f64) -> bool {
        (a - b).abs() <= tolerance * a.abs().max(b.abs()).max(1.0)
    }

    #[test]
    fn neumaier_recovers_cancelled_terms() {
        let mut sum = Neumaier::default();
        for value in [1.0, 1e100, 1.0, -1e100] {
            sum.add(value);
        }
        assert_eq!(sum.total(), 2.0);
    }

    #[test]
    fn hand_computed_two_scenario_example() {
        // Same case as the TypeScript test: W = 2882 and 3272, W0 = 3000.
        let input = CubeInput {
            instrument_count: 2,
            horizons: vec![Horizon {
                years: 1.0,
                label: None,
            }],
            scenario_count: 2,
            returns: vec![0.1, -0.2, -0.1, 0.3],
            returns_file: None,
            accounts: vec![
                Account {
                    liquidation_tax_rate: 0.3,
                    cash_yield: vec![0.02],
                    loss_offset: false,
                },
                Account {
                    liquidation_tax_rate: 0.3,
                    cash_yield: vec![0.0],
                    loss_offset: true,
                },
            ],
            candidates: vec![Candidate {
                label: "MIXED".into(),
                positions: vec![
                    Position {
                        account: 0,
                        instrument: 0,
                        value_eur: 1000.0,
                        cost_basis_eur: 900.0,
                    },
                    Position {
                        account: 0,
                        instrument: 1,
                        value_eur: 1000.0,
                        cost_basis_eur: 1000.0,
                    },
                    Position {
                        account: 1,
                        instrument: 0,
                        value_eur: 500.0,
                        cost_basis_eur: 400.0,
                    },
                    Position {
                        account: 1,
                        instrument: 1,
                        value_eur: 500.0,
                        cost_basis_eur: 600.0,
                    },
                ],
                cash_eur: vec![100.0, 0.0],
                immediate_cost_eur: 10.0,
            }],
            utility: Utility {
                relative_risk_aversion: 1.0,
                initial_wealth_eur: 3000.0,
                goal_threshold_eur: Some(vec![3300.0]),
            },
            baseline_index: 0,
            safety: None,
        };
        let result = evaluate(&input).unwrap();
        assert!(close(result.mean_wealth_eur[0], 3077.0, 1e-12));
        assert!(close(
            result.stdev_wealth_eur[0],
            195.0 * std::f64::consts::SQRT_2,
            1e-12
        ));
        assert!(close(
            result.certainty_equivalent_eur[0],
            (2882.0f64 * 3272.0).sqrt(),
            1e-12
        ));
        assert!(close(result.cvar95_eur[0], -118.0, 1e-12));
        assert_eq!(result.prob_below_initial[0], 0.5);
        assert_eq!(result.prob_below_goal.as_ref().unwrap()[0], 1.0);
        assert_eq!(result.delta_ce_eur[0], 0.0);
    }

    #[test]
    fn crra_matches_naive_formulas() {
        let sample = [0.31, -0.12, 0.05, 0.4, -0.27, 0.18, 0.02, -0.05];
        let make = |gamma: f64| CubeInput {
            instrument_count: 1,
            horizons: vec![Horizon {
                years: 1.0,
                label: None,
            }],
            scenario_count: sample.len(),
            returns: sample.to_vec(),
            returns_file: None,
            accounts: vec![Account {
                liquidation_tax_rate: 0.0,
                cash_yield: vec![0.0],
                loss_offset: true,
            }],
            candidates: vec![Candidate {
                label: "X".into(),
                positions: vec![Position {
                    account: 0,
                    instrument: 0,
                    value_eur: 1000.0,
                    cost_basis_eur: 1000.0,
                }],
                cash_eur: vec![0.0],
                immediate_cost_eur: 0.0,
            }],
            utility: Utility {
                relative_risk_aversion: gamma,
                initial_wealth_eur: 1000.0,
                goal_threshold_eur: None,
            },
            baseline_index: 0,
            safety: None,
        };
        let ratios: Vec<f64> = sample.iter().map(|r| 1.0 + r).collect();
        let mean = |values: Vec<f64>| values.iter().sum::<f64>() / values.len() as f64;
        let log = 1000.0 * mean(ratios.iter().map(|x| x.ln()).collect()).exp();
        let power = |gamma: f64| {
            1000.0
                * mean(ratios.iter().map(|x| x.powf(1.0 - gamma)).collect())
                    .powf(1.0 / (1.0 - gamma))
        };
        assert!(close(
            evaluate(&make(1.0)).unwrap().certainty_equivalent_eur[0],
            log,
            1e-12
        ));
        for gamma in [0.0, 0.5, 2.0, 7.0] {
            assert!(close(
                evaluate(&make(gamma)).unwrap().certainty_equivalent_eur[0],
                power(gamma),
                1e-12
            ));
        }
        // γ → 1 is continuous (the expm1/log1p form has no cancellation).
        let near = evaluate(&make(1.0 + 1e-12))
            .unwrap()
            .certainty_equivalent_eur[0];
        assert!(close(near, log, 1e-12));
        // tail_count = max(1, ⌊8 / 20⌋) = 1: the worst outcome.
        assert!(close(
            evaluate(&make(1.0)).unwrap().cvar95_eur[0],
            -270.0,
            1e-12
        ));
    }

    #[test]
    fn clamps_ruin_and_counts_it() {
        let input = random_input(5, 7, 200);
        let result = evaluate(&input).unwrap();
        // Candidate 6 pays 40 000 EUR now: always ruined.
        for h in 0..3 {
            assert_eq!(result.clamped_count[6 * 3 + h], 200);
            assert!(close(
                result.certainty_equivalent_eur[6 * 3 + h],
                20_000.0 * WEALTH_FLOOR_FRACTION,
                1e-12
            ));
        }
        assert!(result.total_clamped_count >= 600);
    }

    #[test]
    fn baseline_has_zero_delta() {
        let mut input = random_input(9, 5, 300);
        input.baseline_index = 2;
        let result = evaluate(&input).unwrap();
        for h in 0..3 {
            assert_eq!(result.delta_ce_eur[2 * 3 + h], 0.0);
            assert_eq!(result.delta_ce_std_err_eur[2 * 3 + h], 0.0);
        }
    }

    #[test]
    fn rejects_malformed_input() {
        let mut input = random_input(1, 2, 10);
        input.returns.pop();
        assert!(evaluate(&input).is_err());
        let mut input = random_input(1, 2, 10);
        input.returns[0] = -1.5;
        assert!(evaluate(&input).is_err());
        let mut input = random_input(1, 2, 10);
        input.baseline_index = 2;
        assert!(evaluate(&input).is_err());
        let mut input = random_input(1, 2, 10);
        input.utility.relative_risk_aversion = 51.0;
        assert!(evaluate(&input).is_err());
    }
}
