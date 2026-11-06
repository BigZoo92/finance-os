import type { MarketReturnQuantiles, ModelRouter } from '@finance-os/ai/extraction'
import {
  horizonsFor,
  llmAnswerKey,
  marketContextOf,
  type LlmQuantiles,
} from '@finance-os/finance-engine/forecast-market'
import type { MarketInstrument, PointInTimePanel } from '@finance-os/finance-engine/market'

/**
 * Answers of the language-model challenger for one cycle: one routed call per
 * instrument and horizon, on the context the panel knew at the cutoff. The
 * router's cache serves a repeated context for free, its budget gate stops
 * spending at the cap, and every call is logged with its cost. A failed,
 * refused, invalid or over-budget answer leaves that forecast abstaining.
 */
export const collectLlmForecasts = async (
  router: Pick<ModelRouter, 'extract'>,
  input: {
    panel: PointInTimePanel
    instruments: readonly MarketInstrument[]
    requestId: string
  }
) => {
  const answers = new Map<string, LlmQuantiles>()
  // The context each answer was given, so that the leakage probe can tell whether data
  // published after the cutoff would have changed the question.
  const contexts = new Map<string, string>()
  const statuses: Record<string, number> = {}
  let modelId: string | null = null
  for (const instrument of input.instruments) {
    for (const horizon of horizonsFor(instrument)) {
      const context = marketContextOf(input.panel, instrument.id, horizon)
      if (!context) continue
      contexts.set(llmAnswerKey(instrument.id, horizon.label), context.sha256)
      const outcome = await router.extract<MarketReturnQuantiles>(
        'market_return_quantiles',
        { sha256: context.sha256, kind: 'market_context', text: context.text },
        { requestId: input.requestId }
      )
      statuses[outcome.status] = (statuses[outcome.status] ?? 0) + 1
      if (outcome.status !== 'ok') continue
      modelId = outcome.modelId
      const { q05, q25, q50, q75, q95 } = outcome.output
      answers.set(llmAnswerKey(instrument.id, horizon.label), { q05, q25, q50, q75, q95 })
    }
  }
  return { answers, contexts, modelId, statuses }
}

/**
 * The answers that still apply to another panel at the same cutoff: an answer
 * is kept only when the context it was given is unchanged. Used by the
 * leakage probe; never calls the model.
 */
export const llmAnswersForPanel = (
  collected: { answers: ReadonlyMap<string, LlmQuantiles>; contexts: ReadonlyMap<string, string> },
  panel: PointInTimePanel,
  instruments: readonly MarketInstrument[]
) => {
  const answers = new Map<string, LlmQuantiles>()
  for (const instrument of instruments) {
    for (const horizon of horizonsFor(instrument)) {
      const key = llmAnswerKey(instrument.id, horizon.label)
      const answer = collected.answers.get(key)
      if (
        answer &&
        marketContextOf(panel, instrument.id, horizon)?.sha256 === collected.contexts.get(key)
      ) {
        answers.set(key, answer)
      }
    }
  }
  return answers
}
