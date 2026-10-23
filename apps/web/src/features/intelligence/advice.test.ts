import type { RecommendationViewDto } from '@finance-os/api-contract/intelligence'
import { describe, expect, it } from 'vitest'
import { adviceCaveats, adviceEvidence, adviceKindOf, gainRange, roughEuros } from './advice'

const recommendation = (
  overrides: Partial<RecommendationViewDto> & Pick<RecommendationViewDto, 'id' | 'action'>
): RecommendationViewDto => ({
  book: 'core',
  priority: 50,
  accountId: null,
  wrapper: null,
  instrument: null,
  amountEur: null,
  sizing: null,
  timing: { mode: 'now', notAfter: null, condition: null },
  priceGuard: null,
  executionMode: 'human',
  summary: 'Résumé',
  why: [],
  attribution: [],
  expectedImpact: { deltaCeNetEur: 0, deltaCeSeEur: 0, taxEur: 0, feesEur: 0 },
  confidence: { kind: 'not_applicable' },
  risks: [],
  invalidation: [],
  alternativesRejected: [],
  abstentionCode: null,
  reviewAt: '2026-10-31',
  flash: null,
  status: 'open',
  lastResponseAt: null,
  ...overrides,
})

describe('advice kinds', () => {
  it('reads an abstention first, then what the advice rests on', () => {
    expect(adviceKindOf(recommendation({ id: 'e:MOVE:x', action: 'MOVE' }))).toBe('household')
    expect(
      adviceKindOf(recommendation({ id: 'e:BUY:x', action: 'BUY', basis: 'model_informed' }))
    ).toBe('model')
    // Episodes recorded before `basis` existed: the meta engine's own ids.
    expect(
      adviceKindOf(recommendation({ id: 'e:meta:STAGED_PLAN:surplus:0', action: 'BUY' }))
    ).toBe('model')
    expect(
      adviceKindOf(recommendation({ id: 'e:meta:SAT', action: 'BUY', book: 'satellite' }))
    ).toBe('promoted')
    expect(
      adviceKindOf(
        recommendation({
          id: 'e:meta:HOLD:line',
          action: 'ABSTAIN',
          basis: 'model_informed',
          abstentionCode: 'INSUFFICIENT_EVIDENCE',
        })
      )
    ).toBe('abstention')
    expect(
      adviceKindOf(
        recommendation({
          id: 'e:REVIEW:x',
          action: 'REVIEW',
          abstentionCode: 'DATA_QUALITY_TOO_LOW',
        })
      )
    ).toBe('abstention')
  })

  it('never states a rule as model evidence', () => {
    expect(adviceEvidence(recommendation({ id: 'e:MOVE:x', action: 'MOVE' }), null)).toBe(
      'Règles et données du foyer, sans prévision'
    )
  })
})

describe('gain ranges', () => {
  it('rounds to whole euros, 5 € beyond 100 € and 10 € beyond 1 000 €, and keeps the bounds', () => {
    expect(roughEuros(54.12)).toBe(54)
    expect(roughEuros(-0.4)).toBe(0)
    expect(roughEuros(167.4)).toBe(165)
    expect(roughEuros(1_234)).toBe(1_230)
    const range = gainRange(
      recommendation({
        id: 'e:BUY:x',
        action: 'BUY',
        expectedImpact: {
          deltaCeNetEur: 54.12,
          deltaCeSeEur: 2,
          taxEur: 0,
          feesEur: 5,
          range: { lowerEur: -13.4, upperEur: 196.8, level: 0.1 },
          robustLowerEur: -13.4,
        },
      })
    )
    expect(range).toEqual({
      expectedEur: 54,
      lowerEur: -13,
      upperEur: 195,
      robustLowerEur: -13,
      levelPercent: 10,
    })
    expect(gainRange(recommendation({ id: 'e:MOVE:x', action: 'MOVE' }))).toBeNull()
  })

  it('says why simulated advice could be wrong, including a negative unfavourable case', () => {
    const caveats = adviceCaveats(
      recommendation({
        id: 'e:BUY:x',
        action: 'BUY',
        basis: 'model_informed',
        invalidation: [{ predicate: 'p', description: 'Un besoin de liquidité imprévu.' }],
        expectedImpact: {
          deltaCeNetEur: 40,
          deltaCeSeEur: 2,
          taxEur: 0,
          feesEur: 5,
          range: { lowerEur: -20, upperEur: 90, level: 0.1 },
        },
      }),
      null
    )
    expect(caveats[0]).toBe('Un besoin de liquidité imprévu.')
    expect(caveats.some(line => line.includes('pas une promesse'))).toBe(true)
    expect(caveats.some(line => line.includes('le gain est négatif'))).toBe(true)
  })
})
