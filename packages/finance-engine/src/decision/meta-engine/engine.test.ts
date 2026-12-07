import { describe, expect, it } from 'bun:test'
import type { DecisionInput } from '../types'
import { applyMetaDecision } from './apply'
import { buildCandidateSet } from './candidates'
import { impliedRiskAversion, runMetaDecision } from './engine'
import {
  disagreeingModelViews,
  FIXTURE_BONDS,
  FIXTURE_CTO_WORLD,
  FIXTURE_WORLD,
  fixtureCoreInput as coreInput,
  fixtureForecast,
  fixtureMetaInput as metaInput,
  fixtureModelView,
  thinMarginMetaInput,
} from './fixtures'
import { DEFAULT_ROBUSTNESS_CONFIG, type MetaDecisionInput } from './types'

const WORLD = FIXTURE_WORLD
const BONDS = FIXTURE_BONDS
const CTO_WORLD = FIXTURE_CTO_WORLD

const kinds = (decision: ReturnType<typeof runMetaDecision>, resource: string) =>
  decision.candidates
    .filter(candidate => candidate.resource === resource)
    .map(candidate => candidate.kind)
    .sort()

describe('meta decision engine', () => {
  it('builds the complete candidate set before selecting anything', () => {
    const decision = runMetaDecision(metaInput(coreInput()))
    expect(decision.candidates[0]?.kind).toBe('DO_NOTHING')
    expect(kinds(decision, 'surplus')).toEqual(
      expect.arrayContaining([
        'KEEP_CASH',
        'PARK_DEFENSIVE',
        'CORE_PLAN',
        'CORE_PLAN_HALF',
        'STAGED_PLAN',
        'ALT_WRAPPER',
      ])
    )
    // Every candidate carries its after-tax, after-fee metrics at both horizons.
    for (const candidate of decision.candidates)
      expect(candidate.metrics.map(row => row.horizon)).toEqual(['63s', '252s'])
  })

  it('implies a risk aversion consistent with the owner policy', () => {
    const risk = impliedRiskAversion(metaInput(coreInput()))
    expect(risk.source).toBe('implied_by_policy')
    expect(risk.value).toBeGreaterThan(1.5)
    expect(risk.value).toBeLessThan(4)
  })

  it('invests the surplus when it beats doing nothing, and prefers the old PEA to the CTO', () => {
    const decision = runMetaDecision(metaInput(coreInput()))
    const surplus = decision.candidates.filter(candidate => candidate.resource === 'surplus')
    const chosen = surplus.find(candidate => candidate.status === 'selected')
    expect(chosen?.kind).not.toBe('KEEP_CASH')
    const gain = (kind: string) =>
      surplus.find(candidate => candidate.kind === kind)?.metrics[1]?.deltaCeEur as number
    expect(gain('CORE_PLAN')).toBeGreaterThan(gain('KEEP_CASH'))
    // Same exposure, CTO taxed at 31.4 % on gains vs 18.6 % in a PEA older than 5 years.
    expect(gain('ALT_WRAPPER')).toBeLessThan(gain('CORE_PLAN'))
    expect(decision.plan.metrics[1]?.deltaCeEur as number).toBeGreaterThan(0)
  })

  it('chooses to do nothing, and says why, when no gain clears the threshold', () => {
    const core = coreInput()
    const decision = runMetaDecision(
      metaInput({ ...core, policy: { ...core.policy, minActionGainEur: 1_000_000 } })
    )
    const chosen = decision.candidates.find(
      candidate => candidate.resource === 'surplus' && candidate.status === 'selected'
    )
    expect(chosen?.kind).toBe('KEEP_CASH')
    const plan = decision.candidates.find(candidate => candidate.kind === 'CORE_PLAN')
    expect(plan?.rejectionReason).toContain('sous le seuil')
    // A rejected plan with a positive expected gain is kept as a shadow decision.
    expect(decision.shadow.some(item => item.kind === 'CORE_PLAN')).toBe(true)
  })

  it('treats a regulatory exit as mandatory: holding is infeasible', () => {
    const core = coreInput()
    const crypto: DecisionInput = {
      ...core,
      accounts: [
        ...core.accounts,
        {
          id: 'binance',
          wrapper: 'CRYPTO',
          displayName: 'Binance',
          venueId: 'binance_fr',
          openedAt: null,
          humanExecutionOnly: true,
        },
      ],
      holdings: [
        ...core.holdings,
        {
          accountId: 'binance',
          instrumentId: 'crypto:BTC',
          name: 'Bitcoin',
          isin: null,
          assetClass: 'crypto',
          isBroadIndex: false,
          peaEligible: false,
          quantity: 0.02,
          valueEur: 1_500,
          costBasisEur: 1_000,
          unitPriceEur: 75_000,
          priceAsOf: '2026-11-01',
        },
      ],
    }
    const decision = runMetaDecision(metaInput(crypto))
    const line = decision.candidates.filter(candidate =>
      candidate.resource.startsWith('line:binance')
    )
    expect(line.find(candidate => candidate.kind === 'HOLD')?.status).toBe('infeasible')
    expect(line.find(candidate => candidate.status === 'selected')?.mandatory).toBe(true)
    // No forecast for bitcoin here: the class prior is used, and said.
    expect(decision.forecastSources['crypto:BTC']).toBe('class_prior')
    expect(decision.issues.some(issue => issue.includes('crypto:BTC'))).toBe(true)
  })

  it('never tilts the core without promoted evidence and keeps satellite ideas in shadow', () => {
    const decision = runMetaDecision(
      metaInput(coreInput(), {
        satellite: {
          promoted: [],
          shadow: [
            {
              strategyId: 'market.trend.tsmom_12m',
              instrumentId: CTO_WORLD,
              expectedExcess: 0.02,
              evidenceLevel: 'SHADOW',
              weight: 0,
            },
          ],
        },
      })
    )
    expect(decision.evidence.alphaTiltApplied).toBe(false)
    expect(decision.evidence.statement).toContain('Aucun alpha net démontré')
    const satellite = decision.candidates.find(candidate => candidate.kind === 'SATELLITE')
    expect(satellite?.status).toBe('infeasible')
    expect(satellite?.violations).toContain('stratégie non promue')
    expect(decision.shadow.some(item => item.kind === 'SATELLITE')).toBe(true)
  })

  it('is deterministic', () => {
    const input = metaInput(coreInput())
    expect(runMetaDecision(input)).toEqual(runMetaDecision(input))
  })

  it('values the baseline at the household wealth, cash included', () => {
    const set = buildCandidateSet(metaInput(coreInput()))
    expect(set.baseline.cash.get('current')).toBe(9_000)
    expect(set.baseline.positions.map(position => position.instrumentId).sort()).toEqual(
      [WORLD, BONDS].sort()
    )
    expect(runMetaDecision(metaInput(coreInput())).initialWealthEur).toBe(68_000)
  })
})

describe('applying the meta decision to the recommendations', () => {
  it('keeps the core plan when it wins and adds the comparison (plug-in rule)', () => {
    const input = metaInput(coreInput())
    const decision = runMetaDecision({ ...input, config: { ...input.config, robustness: null } })
    const applied = applyMetaDecision(input.core.output, decision, '2026-11-02')
    const buys = applied.recommendations.filter(
      rec => rec.action === 'BUY' || rec.action === 'CONTRIBUTE'
    )
    expect(buys.length).toBeGreaterThan(0)
    for (const rec of buys) {
      expect(rec.why.some(line => line.includes('Équivalent certain'))).toBe(true)
      expect(rec.expectedImpact.range).toBeUndefined()
      expect(
        rec.alternativesRejected.some(alternative => alternative.action.includes('liquidités'))
      ).toBe(true)
    }
  })

  it('states the expected gain as a plausible range with its alternatives (robust rule)', () => {
    const input = metaInput(coreInput())
    const applied = applyMetaDecision(input.core.output, runMetaDecision(input), '2026-11-02')
    const buys = applied.recommendations.filter(rec => rec.action === 'BUY')
    expect(buys.length).toBeGreaterThan(0)
    for (const rec of buys) {
      const { deltaCeNetEur, range, robustLowerEur } = rec.expectedImpact
      expect(range?.level).toBe(0.1)
      expect(range?.lowerEur as number).toBeLessThan(deltaCeNetEur)
      expect(deltaCeNetEur).toBeLessThan(range?.upperEur as number)
      expect(robustLowerEur).toBe(range?.lowerEur as number)
      expect(rec.basis).toBe('model_informed')
      expect(rec.why.some(line => line.includes('Fourchette plausible'))).toBe(true)
      expect(rec.why.some(line => line.includes('pas une promesse'))).toBe(true)
      expect(rec.alternativesRejected.map(alternative => alternative.action)).toContain(
        'Plan du cœur'
      )
    }
  })

  it('turns an apparent but uncertain gain into an explicit abstention', () => {
    const input = thinMarginMetaInput()
    const applied = applyMetaDecision(input.core.output, runMetaDecision(input), '2026-11-02')
    const abstain = applied.recommendations.find(rec => rec.action === 'ABSTAIN')
    expect(abstain).toMatchObject({
      abstentionCode: 'INSUFFICIENT_EVIDENCE',
      amountEur: null,
      basis: 'model_informed',
    })
    expect(abstain?.summary).toContain('Abstention')
    expect(abstain?.why[0]).toContain('incertitude des paramètres')
    // What the core proposed stays visible, with the reason it is held back.
    expect(abstain?.why.some(line => line.startsWith('Proposition du cœur non retenue'))).toBe(true)
    expect(abstain?.invalidation[0]?.description).toContain('gain minimal de 20 €')
    expect(
      applied.recommendations.some(rec => rec.action === 'BUY' || rec.action === 'CONTRIBUTE')
    ).toBe(false)
    expect(applied.headline.verdict).toBe('HOLD')
  })

  it('turns a "do nothing" win into a WAIT recommendation and a HOLD headline', () => {
    const core = coreInput()
    const input = metaInput({ ...core, policy: { ...core.policy, minActionGainEur: 1_000_000 } })
    const applied = applyMetaDecision(input.core.output, runMetaDecision(input), '2026-11-02')
    const wait = applied.recommendations.find(rec => rec.action === 'WAIT')
    expect(wait?.summary).toContain('Garder l’excédent en liquidités')
    expect(wait?.why[0]).toContain('Ne rien faire est une décision')
    expect(
      applied.recommendations.some(rec => rec.action === 'BUY' || rec.action === 'CONTRIBUTE')
    ).toBe(false)
    expect(applied.headline.verdict).toBe('HOLD')
  })
})

describe('robust selection rule', () => {
  type Decision = ReturnType<typeof runMetaDecision>
  const surplus = (decision: Decision, kind: string) =>
    decision.candidates.find(
      candidate => candidate.resource === 'surplus' && candidate.kind === kind
    ) as Decision['candidates'][number]
  const at = (input: MetaDecisionInput, scenarioCount: number) =>
    runMetaDecision({ ...input, config: { ...input.config, scenarioCount } })

  it('does not let more simulations turn an uncertain gain into an action', () => {
    const input = thinMarginMetaInput()
    const plugIn = { ...input, config: { ...input.config, robustness: null } }
    // Plug-in rule: two standard errors hide the gain at 1 000 scenarios, not at 50 000.
    expect(surplus(at(plugIn, 1_000), 'KEEP_CASH').status).toBe('selected')
    expect(surplus(at(plugIn, 50_000), 'STAGED_PLAN').status).toBe('selected')
    for (const count of [1_000, 4_000, 50_000]) {
      const decision = at(input, count)
      const staged = surplus(decision, 'STAGED_PLAN')
      expect(surplus(decision, 'KEEP_CASH').status).toBe('selected')
      expect(staged.status).toBe('rejected')
      // The threshold keeps the economic margin: far above the 20 € minimum at any N.
      expect(staged.robustness?.thresholdEur as number).toBeGreaterThan(200)
      expect(staged.robustness?.uncertaintyMarginEur as number).toBeGreaterThan(
        staged.robustness?.numericalMarginEur as number
      )
      // At 1 000 scenarios the expected gain itself is not resolved (± 2 s.e. ≈ 100 €).
      if (count === 1_000) continue
      expect(staged.robustness?.binding).toBe('parameters')
      expect(staged.rejectionReason).toContain('non robuste')
      // Doing nothing is an explicit abstention with its reason.
      expect(decision.abstentions).toEqual([
        expect.objectContaining({
          resource: 'surplus',
          code: 'PARAMETER_UNCERTAINTY',
          candidateId: staged.id,
        }),
      ])
    }
  })

  it('reads a short-history forecast with its wider intervals, says so and still abstains', () => {
    /** The equity lines on one year of history: M0s, 1.4 times wider, marked short. */
    const shortHistory = (input: MetaDecisionInput): MetaDecisionInput => {
      const forecasts = new Map(input.forecasts)
      for (const id of [WORLD, CTO_WORLD]) {
        const widened = fixtureForecast(id, 0.035, 0.16 * 1.4, 1)
        forecasts.set(
          id,
          new Map(
            [...widened].map(([label, forecast]) => [
              label,
              {
                ...forecast,
                history: 'short' as const,
                members: [{ modelId: 'market.m0s.short_history', version: '1', weight: 1 }],
              },
            ])
          )
        )
      }
      return { ...input, forecasts }
    }
    const full = runMetaDecision(metaInput(coreInput()))
    const short = runMetaDecision(shortHistory(metaInput(coreInput())))
    expect(short.forecastSources[WORLD]).toBe('forecast_short_history')
    expect(short.forecastSources[BONDS]).toBe('forecast')
    expect(
      short.issues.some(issue => issue.startsWith(`historique court (1 an) pour ${WORLD}`))
    ).toBe(true)
    // The wider intervals lower the robust bound of the same plan.
    expect(surplus(short, 'CORE_PLAN').robustness?.robustLowerEur as number).toBeLessThan(
      surplus(full, 'CORE_PLAN').robustness?.robustLowerEur as number
    )
    // Where the robust bound fails, the decision abstains as before.
    const thin = runMetaDecision(shortHistory(thinMarginMetaInput()))
    expect(surplus(thin, 'KEEP_CASH').status).toBe('selected')
    expect(surplus(thin, 'STAGED_PLAN').status).toBe('rejected')
  })

  it('keeps the threshold at the minimum gain when the outcome is certain', () => {
    const decision = runMetaDecision(metaInput(coreInput()))
    const park = surplus(decision, 'PARK_DEFENSIVE')
    expect(park.robustness?.uncertaintyMarginEur as number).toBeLessThan(1)
    expect(park.robustness?.thresholdEur as number).toBeLessThan(21)
    // The predictive gain of a risky plan is below its plug-in gain (estimation risk).
    const plan = surplus(decision, 'CORE_PLAN')
    expect(plan.robustness?.predictiveDeltaCeEur as number).toBeLessThan(
      plan.metrics[1]?.deltaCeEur as number
    )
    expect(plan.robustness?.parameterLowerEur as number).toBeLessThan(
      plan.robustness?.parameterUpperEur as number
    )
    expect(decision.rule).toEqual(
      expect.objectContaining({ kind: 'robust', quantile: 0.1, parameterDraws: 32 })
    )
  })

  it('lets a plausible model veto an action, ignores an unregistered one, never tilts', () => {
    const decision = runMetaDecision(
      metaInput(coreInput(), { modelViews: disagreeingModelViews() })
    )
    expect(decision.rule?.plausibleModels).toEqual(['fixture.trend.bearish'])
    const plan = surplus(decision, 'CORE_PLAN')
    expect(plan.status).toBe('rejected')
    expect(plan.robustness?.binding).toBe('models')
    expect(plan.robustness?.worstModel?.modelId).toBe('fixture.trend.bearish')
    expect(plan.rejectionReason).toContain('fixture.trend.bearish')
    // A bullish plausible model cannot raise the bound above the parameter quantile.
    const bullish = runMetaDecision(
      metaInput(coreInput(), {
        modelViews: [
          fixtureModelView('fixture.bullish', 'SHADOW', [
            { instrumentId: WORLD, excess: 0.2, volatility: 0.16 },
            { instrumentId: CTO_WORLD, excess: 0.2, volatility: 0.16 },
          ]),
        ],
      })
    )
    const bullishPlan = surplus(bullish, 'CORE_PLAN')
    expect(bullishPlan.robustness?.robustLowerEur).toBe(
      bullishPlan.robustness?.parameterLowerEur as number
    )
    expect(bullishPlan.metrics).toEqual(
      surplus(runMetaDecision(metaInput(coreInput())), 'CORE_PLAN').metrics
    )
  })

  it('refuses to worsen a pessimistic tail beyond the declared loss tolerance', () => {
    const core = coreInput()
    const decision = runMetaDecision(
      metaInput({ ...core, household: { ...core.household, maxDrawdownTolerance: 0.14 } })
    )
    expect(surplus(decision, 'CORE_PLAN').robustness?.binding).toBe('tail')
    expect(surplus(decision, 'CORE_PLAN').rejectionReason).toContain('tolérance de perte')
    // Parking the cash does not worsen the tail: it is chosen, no abstention needed.
    expect(surplus(decision, 'PARK_DEFENSIVE').status).toBe('selected')
    expect(decision.abstentions).toEqual([])
  })

  it('keeps the plug-in rule available for the robustness study only', () => {
    const input = metaInput(coreInput())
    const decision = runMetaDecision({ ...input, config: { ...input.config, robustness: null } })
    expect(decision.rule?.kind).toBe('plug_in')
    expect(decision.candidates.every(candidate => candidate.robustness === null)).toBe(true)
    expect(decision.plan.robustness).toBeNull()
    expect(() =>
      runMetaDecision({
        ...input,
        config: { ...input.config, robustness: { ...DEFAULT_ROBUSTNESS_CONFIG, quantile: 0.7 } },
      })
    ).toThrow(RangeError)
  })

  it('reports the plan range and is deterministic', () => {
    const input = metaInput(coreInput())
    const decision = runMetaDecision(input)
    const range = decision.plan.robustness
    expect(range?.parameterLowerEur as number).toBeLessThan(range?.predictiveDeltaCeEur as number)
    expect(range?.predictiveDeltaCeEur as number).toBeLessThan(range?.parameterUpperEur as number)
    expect(runMetaDecision(input)).toEqual(decision)
  })
})
