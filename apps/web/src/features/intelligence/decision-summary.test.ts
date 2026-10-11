import type {
  InvestmentsDecisionView,
  RecommendationViewDto,
} from '@finance-os/api-contract/intelligence'
import { describe, expect, it } from 'vitest'
import { openActionRecommendations, openActionsLabel } from './decision-summary'

const recommendation = (
  overrides: Pick<RecommendationViewDto, 'id' | 'action'> & Partial<RecommendationViewDto>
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
  summary: overrides.id,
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

const view = (
  status: InvestmentsDecisionView['status'],
  accounts: RecommendationViewDto[],
  general: RecommendationViewDto[]
) =>
  ({
    mode: 'admin',
    status,
    accounts: [
      {
        accountId: 'pea',
        wrapper: 'PEA',
        displayName: 'PEA',
        venueName: null,
        venueStatus: null,
        executionMode: 'human',
        valueEur: null,
        recommendations: accounts,
      },
    ],
    general,
  }) as unknown as InvestmentsDecisionView

describe('openActionRecommendations', () => {
  it('keeps only the open recommendations that ask the owner to act, accounts and general', () => {
    const decision = view(
      'ready',
      [
        recommendation({ id: 'ep-1:CONTRIBUTE:pea', action: 'CONTRIBUTE' }),
        recommendation({ id: 'ep-1:HOLD:pea', action: 'HOLD' }),
        recommendation({ id: 'ep-1:SELL:pea', action: 'SELL', status: 'executed' }),
      ],
      [
        recommendation({ id: 'ep-1:REVIEW:general', action: 'REVIEW' }),
        recommendation({ id: 'ep-1:WAIT:general', action: 'WAIT' }),
        recommendation({ id: 'ep-1:ABSTAIN:general', action: 'ABSTAIN' }),
        recommendation({ id: 'ep-1:MOVE:general', action: 'MOVE', status: 'not_followed' }),
      ]
    )

    expect(openActionRecommendations(decision).map(item => item.id)).toEqual([
      'ep-1:CONTRIBUTE:pea',
      'ep-1:REVIEW:general',
    ])
  })

  it('counts nothing without a recorded decision', () => {
    const decision = view('no_episode', [recommendation({ id: 'ep-1:BUY:pea', action: 'BUY' })], [])
    expect(openActionRecommendations(decision)).toEqual([])
  })

  it('labels the count in French without forbidden punctuation', () => {
    expect(openActionsLabel(0)).toBe('Aucune action à traiter')
    expect(openActionsLabel(1)).toBe('1 action à traiter')
    expect(openActionsLabel(3)).toBe('3 actions à traiter')
  })
})
