import { describe, expect, it } from 'bun:test'
import { metaDecisionViewSchema } from '@finance-os/api-contract/intelligence'
import { getDemoStoredDecisions } from './demo-decision'
import { readableMetaIssues, toMetaView } from './view-meta'

const [september, october] = getDemoStoredDecisions()

describe('meta comparison on the Investments page', () => {
  it('is null when the Wealth Core decided alone', () => {
    expect(september && toMetaView(september)).toBeNull()
  })

  it('groups every compared candidate by resource, the choice first, and parses', () => {
    if (!october) throw new Error('demo has no October episode')
    const view = toMetaView(october)
    expect(view).not.toBeNull()
    expect(metaDecisionViewSchema.parse(view)).toEqual(view as NonNullable<typeof view>)
    expect(view?.decisionHorizon).toBe('1y')
    expect(view?.riskAversion.source).toBe('implied_by_policy')
    expect(view?.evidence).toMatchObject({ level: 'SHADOW', alphaTiltApplied: false })

    const resources = view?.resources ?? []
    expect(resources.map(resource => resource.kind)).toEqual(['surplus', 'line', 'line'])
    const surplus = resources[0]
    expect(surplus?.label).toBe('Excédent investissable')
    // Meta engine 2.0: the full plan's gain is not robust to the parameters; the staged
    // plan's is, so it is chosen.
    expect(surplus?.candidates[0]).toMatchObject({
      kind: 'STAGED_PLAN',
      status: 'selected',
      reason: null,
    })
    expect(surplus?.candidates.map(candidate => candidate.kind)).toEqual(
      expect.arrayContaining([
        'KEEP_CASH',
        'PARK_DEFENSIVE',
        'CORE_PLAN',
        'CORE_PLAN_HALF',
        'ALT_WRAPPER',
      ])
    )
    expect(surplus?.candidates.find(candidate => candidate.kind === 'CORE_PLAN')?.reason).toContain(
      'non robuste'
    )
    // Doing nothing is the baseline of every comparison, not a candidate of a resource.
    expect(
      resources.flatMap(resource => resource.candidates).some(c => c.kind === 'DO_NOTHING')
    ).toBe(false)

    const stablecoin = resources.find(resource => resource.label.startsWith('Stablecoin USDX'))
    expect(stablecoin).toMatchObject({ accountId: 'demo-crypto', mandatory: true })
    const hold = stablecoin?.candidates.find(candidate => candidate.kind === 'HOLD')
    expect(hold).toMatchObject({ status: 'infeasible', reason: 'sortie réglementaire obligatoire' })

    const stock = resources.find(resource => resource.label === 'Action A, Compte-titres')
    expect(stock?.candidates[0]).toMatchObject({ kind: 'HOLD', status: 'selected' })
    const reduce = stock?.candidates.find(candidate => candidate.kind === 'CORE_ACTION')
    expect(reduce?.status).toBe('rejected')
    const oneYear = reduce?.metrics.find(row => row.horizon === '1y')
    // The reduction would have cleared the old plug-in threshold (minimum gain and two
    // simulation standard errors) but not the robust one.
    expect(oneYear?.deltaCeEur ?? 0).toBeGreaterThan(
      Math.max(20, 2 * (oneYear?.deltaCeStdErrEur ?? 0))
    )
    expect(reduce?.reason).toContain('non robuste')
    expect(reduce?.taxesEur).toBeCloseTo(89.43, 2)

    expect(view?.forecasts.used).toBe(10)
    expect(
      view?.forecasts.sources.find(source => source.instrumentId === 'crypto:USDX')
    ).toMatchObject({ source: 'class_prior', name: 'Stablecoin USDX (fictif)' })
    expect(view?.shadowCount).toBeGreaterThan(0)
    expect(view?.plan.riskGate.passed).toBe(true)
  })

  it('names instruments in the issues, reports a symmetric gap once, and drops semicolons', () => {
    const names = new Map([
      ['crypto:BTC', 'Bitcoin'],
      ['crypto:USDX', 'USDX'],
    ])
    expect(
      readableMetaIssues(
        [
          'aucune prévision pour crypto:USDX : hypothèse de classe (stablecoin) utilisée',
          'corrélation inconnue entre crypto:BTC et crypto:USDX : supposée nulle',
          'corrélation inconnue entre crypto:USDX et crypto:BTC : supposée nulle',
          'ressource surplus : a ; b',
        ],
        id => names.get(id) ?? null
      )
    ).toEqual([
      'aucune prévision pour USDX : hypothèse de classe (stablecoin) utilisée',
      'corrélation inconnue entre Bitcoin et USDX : supposée nulle',
      'ressource surplus : a, b',
    ])
  })
})
