import { describe, expect, it } from 'bun:test'
import type { Recommendation } from '@finance-os/finance-engine/decision'
import type { StoredDecision } from './episode-record'
import { monthlyNotificationText } from './flash-policy'
import { buildMonthlyReport, pickMonthEpisode, previousMonthOf } from './monthly-report'

const ALPHA_STATUS = 'Aucun alpha net démontré'
// The notification never names alpha at all (notification-quality.test.ts).
const NOTIFICATION_STATUS = 'Aucune stratégie promue par le test préenregistré'

const recommendation = (overrides: Partial<Recommendation>): Recommendation => ({
  id: 'ep:BUY:cto:isin:US0378331005',
  book: 'core',
  action: 'BUY',
  priority: 40,
  accountId: 'cto',
  wrapper: 'CTO',
  instrument: { id: 'isin:US0378331005', name: 'Apple Inc', isin: 'US0378331005' },
  amountEur: 1_234.56,
  sizing: null,
  timing: { mode: 'now', notAfter: '2026-10-31', condition: null },
  priceGuard: null,
  executionMode: 'human',
  summary: 'Acheter Apple Inc pour 1 234,56 €',
  why: [],
  attribution: [],
  expectedImpact: { deltaCeNetEur: 12, deltaCeSeEur: 4, taxEur: 0, feesEur: 1 },
  confidence: { kind: 'not_applicable' },
  risks: [],
  invalidation: [],
  alternativesRejected: [],
  abstentionCode: null,
  reviewAt: '2026-11-01',
  flash: null,
  ...overrides,
})

/** A stored episode with only the fields the monthly report reads. */
const stored = (input: {
  id: string
  decidedAt: string
  wealthEur: number
  recommendations: Recommendation[]
  responses?: StoredDecision['responses']
  withdrawn?: StoredDecision['episode']['decision']['withdrawn']
}) =>
  ({
    episode: {
      id: input.id,
      decidedAt: new Date(input.decidedAt),
      decision: {
        headline: { verdict: 'ACT', text: 'Deux actions ce mois-ci.' },
        capital: { financialWealthEur: input.wealthEur, investableEur: 3_000 },
        withdrawn: input.withdrawn ?? [],
      },
      dataQuality: { score: 0.92, issues: ['Fonds euros périmé'], staleRules: [] },
    },
    recommendations: input.recommendations,
    responses: input.responses ?? [],
  }) as unknown as StoredDecision

const response = (recommendationId: string, kind: string, at: string) => ({
  recommendationId,
  response: kind,
  recordedAt: new Date(at),
})

const episode = (id: string, at: string, cadence: string) => ({
  id,
  decidedAt: new Date(at),
  trigger: { cadence },
})

describe('monthly report episode selection', () => {
  it('prefers the monthly cycle, else the latest decision of the month', () => {
    const episodes = [
      episode('daily-early', '2026-10-01T05:00:00Z', 'daily'),
      episode('monthly', '2026-10-01T06:00:00Z', 'monthly'),
      episode('daily-late', '2026-10-20T06:00:00Z', 'daily'),
      episode('september', '2026-09-30T06:00:00Z', 'daily'),
    ]
    expect(pickMonthEpisode(episodes, '2026-10')?.id).toBe('monthly')
    expect(
      pickMonthEpisode(
        episodes.filter(item => item.id !== 'monthly'),
        '2026-10'
      )?.id
    ).toBe('daily-late')
    expect(pickMonthEpisode(episodes, '2026-08')).toBeNull()
  })

  it('rolls the previous month over the year', () => {
    expect(previousMonthOf('2026-01')).toBe('2025-12')
  })
})

describe('monthly report content', () => {
  const previous = stored({
    id: 'sept',
    decidedAt: '2026-09-01T06:00:00Z',
    wealthEur: 100_000,
    recommendations: [
      recommendation({ id: 'sept:a' }),
      recommendation({ id: 'sept:b', action: 'REDUCE' }),
      recommendation({ id: 'sept:c', action: 'PARK', wrapper: 'LIVRET_A' }),
      recommendation({ id: 'sept:d', action: 'CONTRIBUTE', wrapper: 'PEA' }),
      recommendation({ id: 'sept:e', action: 'REBALANCE' }),
      recommendation({ id: 'sept:hold', action: 'HOLD' }),
      recommendation({ id: 'sept:abstain', action: 'ABSTAIN' }),
    ],
    responses: [
      // The latest answer wins, whatever order the rows come in.
      response('sept:a', 'executed', '2026-09-10T10:00:00Z'),
      response('sept:a', 'not_followed', '2026-09-05T10:00:00Z'),
      response('sept:b', 'modified', '2026-09-12T10:00:00Z'),
      response('sept:c', 'executed', '2026-09-03T10:00:00Z'),
      response('sept:c', 'not_followed', '2026-09-20T10:00:00Z'),
      response('sept:d', 'acknowledged', '2026-09-02T10:00:00Z'),
      // Answers to what was never actionable are not part of the follow-up.
      response('sept:hold', 'executed', '2026-09-02T10:00:00Z'),
    ],
  })
  const current = stored({
    id: 'oct',
    decidedAt: '2026-10-01T06:00:00Z',
    wealthEur: 102_345.678,
    recommendations: [
      recommendation({ id: 'oct:buy' }),
      recommendation({
        id: 'oct:park',
        action: 'PARK',
        wrapper: 'LDDS',
        amountEur: 500,
        summary: 'Placer sur le LDDS',
        timing: { mode: 'now', notAfter: null, condition: null },
      }),
      recommendation({ id: 'oct:hold', action: 'HOLD', amountEur: null }),
    ],
    withdrawn: [
      {
        recommendationId: 'sept:e',
        action: 'REBALANCE',
        summary: 'Rééquilibrer',
        reason: 'La situation a changé.',
      },
    ],
  })

  it('lists the month’s actions, withdrawals, capital and data quality', () => {
    const report = buildMonthlyReport({ mode: 'admin', month: '2026-10', current, previous })
    expect(report).toMatchObject({
      mode: 'admin',
      month: '2026-10',
      status: 'ready',
      episodeId: 'oct',
      decidedAt: '2026-10-01T06:00:00.000Z',
      headline: { verdict: 'ACT', text: 'Deux actions ce mois-ci.' },
      withdrawn: [{ recommendationId: 'sept:e', summary: 'Rééquilibrer' }],
      capital: {
        financialWealthEur: 102_345.678,
        changeSincePreviousEur: 2_345.68,
        investableEur: 3_000,
      },
      dataQuality: { score: 0.92, issues: ['Fonds euros périmé'] },
    })
    // Actionable recommendations only, in the episode's order.
    expect(report.actions).toEqual([
      {
        recommendationId: 'oct:buy',
        action: 'BUY',
        wrapper: 'CTO',
        summary: 'Acheter Apple Inc pour 1 234,56 €',
        amountEur: 1_234.56,
        notAfter: '2026-10-31',
      },
      {
        recommendationId: 'oct:park',
        action: 'PARK',
        wrapper: 'LDDS',
        summary: 'Placer sur le LDDS',
        amountEur: 500,
        notAfter: null,
      },
    ])
  })

  it('follows up the previous month: the latest answer counts, the figures add up', () => {
    const report = buildMonthlyReport({ mode: 'admin', month: '2026-10', current, previous })
    expect(report.previousMonth).toEqual({
      month: '2026-09',
      actionable: 5,
      executed: 2,
      notFollowed: 1,
      unanswered: 2,
    })
    const followUp = report.previousMonth
    expect(
      (followUp?.executed ?? 0) + (followUp?.notFollowed ?? 0) + (followUp?.unanswered ?? 0)
    ).toBe(followUp?.actionable ?? -1)
  })

  it('states that no predictive edge is demonstrated, with or without a decision', () => {
    const ready = buildMonthlyReport({ mode: 'demo', month: '2026-10', current, previous: null })
    expect(ready.notes).toEqual([
      `${ALPHA_STATUS} : le cœur suit la politique, la liquidité et la fiscalité.`,
    ])
    expect(ready.previousMonth).toBeNull()
    expect(ready.capital.changeSincePreviousEur).toBeNull()

    const empty = buildMonthlyReport({
      mode: 'admin',
      month: '2026-11',
      current: null,
      previous: current,
    })
    expect(empty).toMatchObject({
      status: 'no_episode',
      episodeId: null,
      decidedAt: null,
      headline: null,
      actions: [],
      withdrawn: [],
      capital: { financialWealthEur: null, changeSincePreviousEur: null, investableEur: null },
      dataQuality: { score: null, issues: [] },
      previousMonth: {
        month: '2026-10',
        actionable: 2,
        executed: 0,
        notFollowed: 0,
        unanswered: 2,
      },
    })
    expect(empty.notes[0]).toBe('Aucune décision enregistrée pour ce mois.')
    expect(empty.notes[1]).toStartWith(ALPHA_STATUS)
  })
})

describe('monthly report alpha lines', () => {
  const current = stored({
    id: 'oct',
    decidedAt: '2026-10-01T06:00:00Z',
    wealthEur: 50_000,
    recommendations: [
      // Due this month: not carried over.
      recommendation({ id: 'oct:buy', reviewAt: '2026-11-03' }),
      // Due next month and unanswered: carried over.
      recommendation({
        id: 'oct:move',
        action: 'MOVE',
        summary: 'Sortir du jeton',
        timing: { mode: 'now', notAfter: '2026-12-31', condition: null },
        reviewAt: '2026-11-15',
      }),
      // Settled already: not carried over.
      recommendation({
        id: 'oct:park',
        action: 'PARK',
        timing: { mode: 'now', notAfter: null, condition: null },
        reviewAt: '2026-11-20',
      }),
      // Not actionable: its review date does not plan anything.
      recommendation({ id: 'oct:hold', action: 'HOLD', reviewAt: '2026-11-02' }),
    ],
    responses: [response('oct:park', 'executed', '2026-10-03T10:00:00Z')],
  })

  it('defaults to no alpha, no calibration and no scored signal when the registries say nothing', () => {
    const report = buildMonthlyReport({ mode: 'admin', month: '2026-10', current, previous: null })
    expect(report.alpha).toEqual({
      status: 'NO_ALPHA_DEMONSTRATED',
      forecastStatus: 'NO_FORECAST_IMPROVEMENT',
      level: 'NONE',
      alphaTiltApplied: false,
      statement: 'Le cœur a décidé seul ce mois-ci : aucune prévision de marché n’a été comparée.',
    })
    expect(report.calibration).toMatchObject({ status: 'no_resolutions', resolved: 0 })
    expect(report.signals).toEqual({
      compared: 0,
      shadowDecisions: 0,
      alphaTiltApplied: false,
      scoreboard: null,
    })
    expect(report.dataQuality.marketIssues).toEqual([])
  })

  it('plans next month: the review date, open actions to carry over and the gates still running', () => {
    const report = buildMonthlyReport({
      mode: 'admin',
      month: '2026-10',
      current,
      previous: null,
      context: {
        alphaStatus: 'NO_ALPHA_DEMONSTRATED',
        forecastStatus: 'NO_FORECAST_IMPROVEMENT',
        calibration: {
          status: 'ready',
          modelId: 'market.m0.fhs_shrunk',
          horizon: '21s',
          resolved: 120,
          effectiveResolutions: 9,
          coverage90: { estimate: 0.84, lower: 0.5, upper: 0.97 },
          meanBrierPositive: 0.249,
          pitUniformityPValue: 0.4,
        },
        scoreboard: {
          horizon: '3m',
          scored: 7,
          selectionConfirmed: 5,
          shadowBetter: 2,
          ties: 0,
          confirmedShare: { estimate: 0.71, lower: 0.36, upper: 0.92 },
          meanRealisedDifferenceEur: { estimate: -12, lower: -30, upper: 5 },
          meanExAnteMarginEur: 14,
          signTestPValue: 0.2266,
        },
        gatesCollecting: 10,
      },
    })
    expect(report.nextMonth).toEqual({
      month: '2026-11',
      reviewAt: '2026-11-03',
      carryOver: [
        {
          recommendationId: 'oct:move',
          action: 'MOVE',
          summary: 'Sortir du jeton',
          notAfter: '2026-12-31',
        },
      ],
      gatesCollecting: 10,
    })
    expect(report.calibration.coverage90?.lower).toBe(0.5)
    expect(report.signals.scoreboard).toEqual({
      horizon: '3m',
      scored: 7,
      selectionConfirmed: 5,
      shadowBetter: 2,
      ties: 0,
      signTestPValue: 0.2266,
    })
    // The note stays the same: no registry figure turns into a claim.
    expect(report.notes).toEqual([
      `${ALPHA_STATUS} : le cœur suit la politique, la liquidité et la fiscalité.`,
    ])
  })

  it('has no review date and nothing to carry over without a decision', () => {
    const report = buildMonthlyReport({
      mode: 'demo',
      month: '2026-12',
      current: null,
      previous: null,
    })
    expect(report.nextMonth).toEqual({
      month: '2027-01',
      reviewAt: null,
      carryOver: [],
      gatesCollecting: 0,
    })
    expect(report.alpha.statement).toBe('Aucune décision enregistrée pour ce mois.')
  })
})

describe('monthly Discord summary (P1)', () => {
  const decidedAt = new Date('2026-10-01T06:00:00Z')

  it('counts actions and wrappers, states the edge status, cites the episode and journal hash', () => {
    const text = monthlyNotificationText({
      decidedAt,
      recommendations: [
        recommendation({ id: 'a', wrapper: 'PEA' }),
        recommendation({ id: 'b', action: 'PARK', wrapper: 'LIVRET_A' }),
        recommendation({ id: 'c', action: 'PARK', wrapper: 'LDDS' }),
        recommendation({ id: 'd', action: 'REDUCE', wrapper: 'PEA' }),
        recommendation({ id: 'e', action: 'REVIEW', wrapper: null }),
        recommendation({ id: 'f', action: 'HOLD', wrapper: 'CRYPTO' }),
        recommendation({ id: 'g', action: 'ABSTAIN', wrapper: 'PER' }),
      ],
      episodeId: '3f2a9c1d-7e44-4b5e-9a0b-0c1d2e3f4a5b',
      chainHead: '13cf465c53b5aa0e9f7d',
    })
    expect(text).toBe(
      `[DÉCISION · OCTOBRE 2026] 5 actions ce mois-ci (PEA, LIVRETS). ${NOTIFICATION_STATUS} : le cœur suit la politique. Détail dans Finance-OS (épisode 3f2a9c1d). Empreinte du journal : 13cf465c53b5.`
    )
  })

  it('says there is nothing to do, uses the singular, and omits a missing hash', () => {
    expect(
      monthlyNotificationText({
        decidedAt: new Date('2027-01-01T06:00:00Z'),
        recommendations: [recommendation({ action: 'HOLD' })],
        episodeId: 'demo-202',
      })
    ).toBe(
      `[DÉCISION · JANVIER 2027] Rien à faire ce mois-ci. ${NOTIFICATION_STATUS} : le cœur suit la politique. Détail dans Finance-OS (épisode demo-202).`
    )
    expect(
      monthlyNotificationText({
        decidedAt,
        recommendations: [recommendation({ wrapper: null })],
        episodeId: 'demo-202',
      })
    ).toStartWith('[DÉCISION · OCTOBRE 2026] 1 action ce mois-ci. ')
  })

  it('never carries an amount, an instrument, a summary or a figure of wealth', () => {
    const text = monthlyNotificationText({
      decidedAt,
      recommendations: [
        recommendation({ amountEur: 98_765.43, summary: 'Vendre 98 765,43 € de Apple Inc' }),
        recommendation({ id: 'b', action: 'SELL', wrapper: 'CRYPTO', amountEur: 7_600 }),
      ],
      episodeId: '3f2a9c1d',
      chainHead: '13cf465c53b5',
    })
    for (const forbidden of [
      '€',
      'EUR',
      '98',
      '765',
      '7600',
      '7 600',
      'Apple',
      'US0378331005',
      'Vendre',
      '%',
    ]) {
      expect(text).not.toContain(forbidden)
    }
    // The only figures are the year and the count, besides the cited ids.
    expect(text.replace(/épisode \w+|journal : \w+/g, '').match(/\d+/g)).toEqual(['2026', '2'])
  })
})
