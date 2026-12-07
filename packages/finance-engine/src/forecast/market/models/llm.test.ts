import { describe, expect, it } from 'bun:test'
import { createMarketIndex } from '../../../market/panel'
import { createSyntheticMarket, weekdaySessions } from '../../../market/synthetic'
import { createMarketModelCatalog } from '../catalog'
import { quantileAt } from '../distribution'
import { createLlmForecaster, llmAnswerKey, marketContextOf, samplesFromQuantiles } from './llm'

const H21 = { sessions: 21, label: '21s' as const }
const sessions = weekdaySessions('2020-01-06', 600)
const store = createSyntheticMarket({
  seed: 9,
  start: '2020-01-06',
  sessions: 600,
  estrPercent: 2,
  instruments: [{ id: 'FUND' }],
})
const cutoff = `${sessions[400]}T20:00:00.000Z`
const panel = createMarketIndex(store).panelAt(cutoff, 'replay')
const answer = { q05: -0.08, q25: -0.02, q50: 0.01, q75: 0.04, q95: 0.1 }

describe('language-model challenger', () => {
  it('turns five quantiles into a distribution that passes through them', () => {
    const samples = samplesFromQuantiles(answer)
    expect(samples).toHaveLength(2000)
    const sorted = Float64Array.from(samples).sort()
    const at = (level: number) => sorted[Math.floor(level * sorted.length)] as number
    expect(at(0.05)).toBeCloseTo(answer.q05, 2)
    expect(at(0.5)).toBeCloseTo(answer.q50, 2)
    expect(at(0.95)).toBeCloseTo(answer.q95, 2)
    expect(Math.min(...samples)).toBeGreaterThanOrEqual(-0.99)
  })

  it('reads a context known at the cutoff only, hashed for the cache', () => {
    const context = marketContextOf(panel, 'FUND', H21)
    expect(context?.text).toContain(`As of: ${sessions[400]}`)
    expect(context?.text).not.toContain(sessions[401] as string)
    // LOOK-AHEAD CANARY: the same market without anything after the cutoff gives the same context.
    const truncated = createSyntheticMarket({
      seed: 9,
      start: '2020-01-06',
      sessions: 401,
      estrPercent: 2,
      instruments: [{ id: 'FUND' }],
    })
    const past = createMarketIndex(truncated).panelAt(cutoff, 'replay')
    expect(marketContextOf(past, 'FUND', H21)?.sha256).toBe(context?.sha256)
    expect(
      marketContextOf(
        createMarketIndex(store).panelAt(`${sessions[100]}T20:00:00.000Z`, 'replay'),
        'FUND',
        H21
      )
    ).toBeNull()
  })

  it('issues from an answer, abstains without one, and versions by model', () => {
    const forecaster = createLlmForecaster({
      modelId: 'anthropic:claude-sonnet-4-6',
      answers: new Map([[llmAnswerKey('FUND', '21s'), answer]]),
    })
    expect(forecaster.version).toBe('anthropic:claude-sonnet-4-6:market-llm-quantiles-v1')
    const [issued] = forecaster.forecast({ panel, instrumentIds: ['FUND'], horizon: H21, seed: 1 })
    expect(issued?.status).toBe('issued')
    expect(quantileAt(issued?.distribution as never, 0.5)).toBeCloseTo(0.01, 2)
    const [missing] = forecaster.forecast({
      panel,
      instrumentIds: ['FUND'],
      horizon: { sessions: 63, label: '63s' },
      seed: 1,
    })
    expect(missing?.status).toBe('abstained')
  })

  it('is absent from the catalog without a configured model', () => {
    const ids = (catalog: ReturnType<typeof createMarketModelCatalog>) =>
      catalog.map(entry => entry.forecaster.id)
    expect(ids(createMarketModelCatalog())).not.toContain('market.llm.quantiles')
    expect(
      ids(createMarketModelCatalog({ llm: { modelId: 'openai:gpt-5.4-mini', answers: new Map() } }))
    ).toContain('market.llm.quantiles')
  })
})
