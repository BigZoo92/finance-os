import type { ActionAttribution, ForecastAttribution } from './outcome'

/**
 * Computed postmortem. The verdict is deterministic; a language model may
 * then write the summary and propose an improvement hypothesis, but that
 * hypothesis only enters the challenger registry (pre-registered, shadow,
 * scored) and never changes production directly.
 */

export type PostmortemCause =
  | 'bad_luck'
  | 'forecast_miscalibrated'
  | 'decision_process'
  | 'execution'
  | 'data_quality'
  | 'unforeseen_event'
  | 'invalidated_thesis'
  | 'no_failure'

export type PostmortemInput = {
  readonly subject: {
    readonly kind: 'decision_action' | 'forecast' | 'shadow_candidate'
    readonly id: string
  }
  readonly forecast: ForecastAttribution | null
  /** PITs of the same model on the same segment, recent first (to tell bad luck from a pattern). */
  readonly recentSegmentPits: readonly number[]
  /**
   * p-value of a calibration test of the segment (PIT uniformity, interval
   * coverage), when one was run: a rejection is a pattern even when few PITs
   * fall in the outer tails (a distribution too narrow by 30 % sends most
   * misses just outside its 90 % interval).
   */
  readonly segmentPitPValue?: number | null
  readonly action: ActionAttribution | null
  /** ΔCE ex ante of the chosen action vs the best rejected candidate (negative: the process chose worse). */
  readonly exAnteMarginEur: number | null
  readonly dataQualityAtDecision: number
  readonly slippageBpsVsModel: number | null
  readonly retractedClaimsUsed: number
  readonly eventsDuringWindow: ReadonlyArray<{ readonly id: string; readonly title: string }>
  readonly thesisInvalidated: boolean
}

export type Postmortem = {
  readonly subject: PostmortemInput['subject']
  readonly causes: readonly PostmortemCause[]
  readonly primaryCause: PostmortemCause
  readonly facts: readonly string[]
  readonly hypothesisDraft: { readonly statement: string; readonly falsification: string } | null
}

/** Share of recent PITs in the outer 5 % tails beyond which misses are a pattern, not luck. */
const PATTERN_TAIL_SHARE = 0.2
const PATTERN_MIN_COUNT = 10
/** Level of the segment's PIT uniformity test below which misses are a pattern. */
const PATTERN_PIT_P_VALUE = 0.05

export const computePostmortem = (input: PostmortemInput): Postmortem => {
  const causes: PostmortemCause[] = []
  const facts: string[] = []
  const tails = input.recentSegmentPits.filter(pit => pit < 0.025 || pit > 0.975)
  const enough = input.recentSegmentPits.length >= PATTERN_MIN_COUNT
  const tailPattern = enough && tails.length / input.recentSegmentPits.length > PATTERN_TAIL_SHARE
  const testPattern =
    enough &&
    input.segmentPitPValue !== undefined &&
    input.segmentPitPValue !== null &&
    input.segmentPitPValue < PATTERN_PIT_P_VALUE
  const pattern = tailPattern || testPattern

  if (input.retractedClaimsUsed > 0) {
    causes.push('data_quality')
    facts.push(`${input.retractedClaimsUsed} affirmation(s) utilisée(s) ont été rétractées depuis`)
  }
  if (input.dataQualityAtDecision < 0.6) {
    causes.push('data_quality')
    facts.push(`qualité des données à la décision : ${input.dataQualityAtDecision.toFixed(2)}`)
  }
  if (input.thesisInvalidated) {
    causes.push('invalidated_thesis')
    facts.push('la thèse a été invalidée pendant la fenêtre')
  }
  if (input.eventsDuringWindow.length > 0 && input.forecast?.tailMiss) {
    causes.push('unforeseen_event')
    facts.push(
      `événements pendant la fenêtre : ${input.eventsDuringWindow.map(event => event.title).join(' ; ')}`
    )
  }
  if (input.forecast) {
    facts.push(
      `PIT ${input.forecast.pit.toFixed(3)}, sens ${input.forecast.directionHit ? 'correct' : 'incorrect'}`
    )
    if (input.forecast.tailMiss && pattern) {
      causes.push('forecast_miscalibrated')
      facts.push(
        `${tails.length}/${input.recentSegmentPits.length} PIT récents dans les queues à 5 %`
      )
      if (testPattern) {
        facts.push(`calibration du segment rejetée (p = ${input.segmentPitPValue?.toPrecision(2)})`)
      }
    }
  }
  if (input.exAnteMarginEur !== null && input.exAnteMarginEur < 0) {
    causes.push('decision_process')
    facts.push(
      `le candidat retenu était ex ante inférieur de ${(-input.exAnteMarginEur).toFixed(0)} € au meilleur rejeté`
    )
  }
  if (input.slippageBpsVsModel !== null && input.slippageBpsVsModel > 20) {
    causes.push('execution')
    facts.push(`glissement supérieur au modèle de ${input.slippageBpsVsModel.toFixed(0)} pb`)
  }
  const lost = (input.action?.totalEur ?? 0) < 0 || (input.forecast?.tailMiss ?? null) !== null
  if (causes.length === 0) causes.push(lost ? 'bad_luck' : 'no_failure')

  const unique = [...new Set(causes)]
  const primary = unique[0] as PostmortemCause
  const hypothesisDraft =
    primary === 'forecast_miscalibrated' && input.forecast
      ? {
          statement:
            input.forecast.volatilityLogRatio !== null && input.forecast.volatilityLogRatio > 0
              ? 'Les distributions du segment sont trop étroites : élargir la volatilité de l’horizon améliore le CRPS sans dégrader la couverture.'
              : 'Le centre des distributions du segment est biaisé : une correction de biais estimée hors échantillon améliore le CRPS.',
          falsification:
            'Challenger pré-enregistré, évalué en shadow ; rejeté si l’e-process sur les différences de CRPS ne dépasse pas son seuil avant la durée maximale.',
        }
      : primary === 'execution'
        ? {
            statement:
              'Le modèle de coûts sous-estime le glissement : recalibrer le demi-écart et l’impact améliore la prévision des coûts réalisés.',
            falsification:
              'Comparer coûts prévus et réalisés sur les prochains ordres paper ; rejeté si l’erreur absolue moyenne ne baisse pas.',
          }
        : null
  return { subject: input.subject, causes: unique, primaryCause: primary, facts, hypothesisDraft }
}
