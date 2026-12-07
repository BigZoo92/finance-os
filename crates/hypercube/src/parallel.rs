//! Rayon port: candidates are distributed across threads, but each candidate
//! is reduced sequentially by the reference kernel, so the output is
//! bit-for-bit identical to [`crate::reference::evaluate`] whatever the thread
//! count or scheduling.

use rayon::prelude::*;

use crate::model::{CubeInput, CubeResult, validate};
use crate::reference::{
    Context, Metrics, Prepared, Scratch, assemble, evaluate_baseline, evaluate_candidate,
};

pub fn evaluate(input: &CubeInput) -> Result<CubeResult, String> {
    validate(input)?;
    let context = Context::new(input);
    let (baseline_metrics, baseline_psi) = evaluate_baseline(input, &context);
    let rows: Vec<Vec<Metrics>> = input
        .candidates
        .par_iter()
        .enumerate()
        .map_init(
            || Scratch::new(&context),
            |scratch, (c, candidate)| {
                if c == input.baseline_index {
                    baseline_metrics.clone()
                } else {
                    let prepared = Prepared::new(candidate, input);
                    evaluate_candidate(&context, &prepared, scratch, Some(&baseline_psi), None)
                }
            },
        )
        .collect();
    Ok(assemble(input, &context, &rows))
}

#[cfg(test)]
mod tests {
    use crate::reference::tests::random_input;

    #[test]
    fn bit_identical_to_reference() {
        for seed in 0..6u64 {
            let mut input = random_input(seed, 37, 1_500);
            input.baseline_index = (seed as usize * 5) % 37;
            input.utility.relative_risk_aversion = [0.0, 0.7, 1.0, 2.0, 4.5, 12.0][seed as usize];
            let reference = crate::reference::evaluate(&input).unwrap();
            let parallel = super::evaluate(&input).unwrap();
            assert!(reference.bit_identical(&parallel), "seed {seed}");
        }
    }

    #[test]
    fn bit_identical_across_thread_counts() {
        let input = random_input(77, 64, 2_000);
        let reference = crate::reference::evaluate(&input).unwrap();
        for threads in [1, 2, 3, 8] {
            let pool = rayon::ThreadPoolBuilder::new()
                .num_threads(threads)
                .build()
                .unwrap();
            let parallel = pool.install(|| super::evaluate(&input).unwrap());
            assert!(reference.bit_identical(&parallel), "{threads} threads");
        }
    }
}
