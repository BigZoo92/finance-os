import type { EngineScore, Side } from './contracts/records'

/**
 * Expected score on a logistic curve of the engine evaluation. The slope is shared
 * with `crates/chess-core/src/analysis.rs` (EXPECTED_SCORE_SLOPE) so the Rust
 * critical-position selection and the TypeScript metrics agree.
 */
export const EXPECTED_SCORE_SLOPE = 0.00368208

/** Centipawn cap used for centipawn loss, so one lost mate does not dominate a mean. */
export const CP_CAP = 1000

export const isMate = (score: EngineScore): score is { readonly mate: number } => 'mate' in score

/** Converts a White-perspective score into the given side's perspective. */
export const forSide = (score: EngineScore, side: Side): EngineScore => {
  if (side === 'white') return score
  return isMate(score) ? { mate: -score.mate } : { cp: -score.cp }
}

/** Expected score in [0, 1] for the side whose perspective `score` is in. */
export const expectedScore = (score: EngineScore): number => {
  if (isMate(score)) return score.mate > 0 ? 1 : 0
  return 1 / (1 + Math.exp(-EXPECTED_SCORE_SLOPE * score.cp))
}

/** Capped centipawns (mate mapped to the cap) for centipawn-loss arithmetic. */
export const cappedCp = (score: EngineScore): number => {
  if (isMate(score)) return score.mate > 0 ? CP_CAP : -CP_CAP
  return Math.max(-CP_CAP, Math.min(CP_CAP, score.cp))
}

/** Short human label: "+1.25", "-0.40", "#3", "#-2" (White perspective unless converted). */
export const formatScore = (score: EngineScore): string => {
  if (isMate(score)) return `#${score.mate > 0 ? '' : '-'}${Math.ceil(Math.abs(score.mate) / 2)}`
  const pawns = score.cp / 100
  return `${pawns >= 0 ? '+' : ''}${pawns.toFixed(2)}`
}
