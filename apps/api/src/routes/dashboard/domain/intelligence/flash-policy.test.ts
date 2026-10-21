import { describe, expect, it } from 'bun:test'
import {
  decideFlash,
  FLASH_BUDGET_MONTHLY,
  FLASH_COOLDOWN_DAYS,
  flashNotificationText,
  quietHoursRelease,
  type RecentFlash,
  summarizeFlash,
} from './flash-policy'

const DAY_MS = 86_400_000
const NOW = new Date('2026-10-21T10:00:00.000Z')

const flash = (overrides: Partial<RecentFlash> = {}): RecentFlash => ({
  dedupeKey: 'risk:concentration:cto',
  flashClass: 'RISK',
  state: 'emitted',
  createdAt: new Date('2026-10-05T10:00:00.000Z'),
  ...overrides,
})

/** `count` discretionary Flash already emitted this month, each on its own subject. */
const usedBudget = (count: number, overrides: Partial<RecentFlash> = {}) =>
  Array.from({ length: count }, (_, index) =>
    flash({ dedupeKey: `risk:subject-${index}`, ...overrides })
  )

const decide = (input: Partial<Parameters<typeof decideFlash>[0]> & { recent?: RecentFlash[] }) =>
  decideFlash({
    flashClass: 'RISK',
    dedupeKey: 'risk:new-subject',
    now: NOW,
    recent: [],
    ...input,
  })

type Verdict = ReturnType<typeof decideFlash>
const EMITTED: Verdict = { state: 'emitted', reason: null }
const BUDGET: Verdict = { state: 'suppressed', reason: 'monthly_budget_exhausted' }
const DUPLICATE: Verdict = { state: 'suppressed', reason: 'duplicate_within_cooldown' }
const NOT_PROMOTED: Verdict = { state: 'suppressed', reason: 'opportunity_strategy_not_promoted' }

describe('Flash monthly budget', () => {
  it('lets four discretionary Flash through in a month, then holds the fifth back', () => {
    expect(FLASH_BUDGET_MONTHLY).toBe(4)
    expect(decide({ recent: usedBudget(3) })).toEqual(EMITTED)
    expect(decide({ recent: usedBudget(4) })).toEqual(BUDGET)
    expect(decide({ flashClass: 'SURPLUS', recent: usedBudget(4) })).toEqual(BUDGET)
    expect(decide({ flashClass: 'THESIS', recent: usedBudget(9) })).toEqual(BUDGET)
  })

  it('counts every Flash that reached the owner, whatever happened next, but no suppressed one', () => {
    const reached = ['emitted', 'acknowledged', 'acted', 'ignored', 'expired'].map((state, index) =>
      flash({ dedupeKey: `risk:${index}`, state })
    )
    expect(summarizeFlash(reached, NOW).budgetUsedThisMonth).toBe(5)
    expect(decide({ recent: reached.slice(0, 4) })).toEqual(BUDGET)
    expect(decide({ recent: usedBudget(10, { state: 'suppressed' }) })).toEqual(EMITTED)
    expect(summarizeFlash(usedBudget(10, { state: 'suppressed' }), NOW).budgetUsedThisMonth).toBe(0)
  })

  it('starts a new budget on the first day of the month', () => {
    const lastMonth = usedBudget(4, { createdAt: new Date('2026-09-30T23:59:59.999Z') })
    expect(decide({ recent: lastMonth })).toEqual(EMITTED)
    const firstInstant = usedBudget(4, { createdAt: new Date('2026-10-01T00:00:00.000Z') })
    expect(decide({ recent: firstInstant })).toEqual(BUDGET)
  })

  it('never holds back nor counts the regulatory, platform and liquidity classes', () => {
    for (const flashClass of ['REGULATORY', 'PLATFORM', 'LIQUIDITY']) {
      expect(decide({ flashClass, recent: usedBudget(4) })).toEqual(EMITTED)
      const exempt = usedBudget(10, { flashClass })
      expect(decide({ recent: exempt })).toEqual(EMITTED)
      expect(summarizeFlash(exempt, NOW).budgetUsedThisMonth).toBe(0)
    }
  })

  it('applies the budget inside one cycle as Flash are raised', () => {
    // The cycle adds each verdict to `recent` before deciding the next one.
    const recent: RecentFlash[] = []
    const verdicts = Array.from({ length: 6 }, (_, index) => {
      const verdict = decide({ dedupeKey: `risk:cycle-${index}`, recent })
      recent.unshift(
        flash({ dedupeKey: `risk:cycle-${index}`, state: verdict.state, createdAt: NOW })
      )
      return verdict.state
    })
    expect(verdicts).toEqual([
      'emitted',
      'emitted',
      'emitted',
      'emitted',
      'suppressed',
      'suppressed',
    ])
    expect(summarizeFlash(recent, NOW).budgetUsedThisMonth).toBe(4)
  })
})

describe('Flash cooldown and deduplication', () => {
  const same = (daysAgo: number, overrides: Partial<RecentFlash> = {}) =>
    flash({
      dedupeKey: 'risk:new-subject',
      createdAt: new Date(NOW.getTime() - daysAgo * DAY_MS),
      ...overrides,
    })

  it('suppresses the same subject for 30 days, boundary included', () => {
    expect(FLASH_COOLDOWN_DAYS).toBe(30)
    expect(decide({ recent: [same(1)] })).toEqual(DUPLICATE)
    expect(decide({ recent: [same(29)] })).toEqual(DUPLICATE)
    expect(decide({ recent: [same(30)] })).toEqual(DUPLICATE)
    expect(
      decide({
        recent: [
          flash({
            dedupeKey: 'risk:new-subject',
            createdAt: new Date(NOW.getTime() - 30 * DAY_MS - 1),
          }),
        ],
      })
    ).toEqual(EMITTED)
    expect(decide({ recent: [same(45)] })).toEqual(EMITTED)
  })

  it('does not count a suppressed or expired Flash as already sent', () => {
    expect(decide({ recent: [same(3, { state: 'suppressed' })] })).toEqual(EMITTED)
    expect(decide({ recent: [same(3, { state: 'expired' })] })).toEqual(EMITTED)
    for (const state of ['emitted', 'acknowledged', 'acted', 'ignored']) {
      expect(decide({ recent: [same(3, { state })] })).toEqual(DUPLICATE)
    }
  })

  it('deduplicates by subject only, across classes and for exempt classes too', () => {
    expect(decide({ recent: [same(3, { dedupeKey: 'risk:other' })] })).toEqual(EMITTED)
    expect(
      decide({ flashClass: 'REGULATORY', recent: [same(3, { flashClass: 'REGULATORY' })] })
    ).toEqual(DUPLICATE)
    expect(decide({ flashClass: 'SURPLUS', recent: [same(3)] })).toEqual(DUPLICATE)
  })

  it('reports the duplicate before the exhausted budget', () => {
    expect(decide({ recent: [...usedBudget(4), same(2)] })).toEqual(DUPLICATE)
  })
})

describe('Flash cancellation', () => {
  it('always tells the owner a Flash they received no longer applies', () => {
    expect(
      decide({ flashClass: 'CANCEL', dedupeKey: 'cancel:ep:rec', recent: usedBudget(4) })
    ).toEqual(EMITTED)
    expect(
      decide({ flashClass: 'CANCEL', dedupeKey: 'cancel:ep:rec', recent: usedBudget(12) })
    ).toEqual(EMITTED)
  })

  it('still counts the cancellation against the budget and never repeats it', () => {
    const cancelled = flash({ flashClass: 'CANCEL', dedupeKey: 'cancel:ep:rec' })
    expect(summarizeFlash([...usedBudget(3), cancelled], NOW).budgetUsedThisMonth).toBe(4)
    expect(decide({ recent: [...usedBudget(3), cancelled] })).toEqual(BUDGET)
    expect(
      decide({ flashClass: 'CANCEL', dedupeKey: 'cancel:ep:rec', recent: [cancelled] })
    ).toEqual(DUPLICATE)
  })
})

describe('OPPORTUNITY Flash', () => {
  it('is suppressed unless its strategy is promoted', () => {
    expect(decide({ flashClass: 'OPPORTUNITY' })).toEqual(NOT_PROMOTED)
    expect(decide({ flashClass: 'OPPORTUNITY', promotedStrategyId: null })).toEqual(NOT_PROMOTED)
    expect(decide({ flashClass: 'OPPORTUNITY', promotedStrategyId: '' })).toEqual(NOT_PROMOTED)
    expect(decide({ flashClass: 'OPPORTUNITY', promotedStrategyId: '  ' })).toEqual(NOT_PROMOTED)
    expect(
      decide({ flashClass: 'OPPORTUNITY', promotedStrategyId: 'strategy:momentum-v2' })
    ).toEqual(EMITTED)
  })

  it('stays discretionary once promoted: budget and cooldown apply', () => {
    const promoted = { flashClass: 'OPPORTUNITY', promotedStrategyId: 'strategy:momentum-v2' }
    expect(decide({ ...promoted, recent: usedBudget(4) })).toEqual(BUDGET)
    expect(
      decide({
        ...promoted,
        recent: [flash({ dedupeKey: 'risk:new-subject', flashClass: 'OPPORTUNITY' })],
      })
    ).toEqual(DUPLICATE)
    expect(
      summarizeFlash(usedBudget(2, { flashClass: 'OPPORTUNITY' }), NOW).budgetUsedThisMonth
    ).toBe(2)
  })

  it('ignores a promoted strategy on any other class', () => {
    expect(decide({ promotedStrategyId: 'strategy:momentum-v2', recent: usedBudget(4) })).toEqual(
      BUDGET
    )
  })
})

describe('Flash summary', () => {
  it('lists open Flash only and reports the budget', () => {
    const open = flash({ dedupeKey: 'a', state: 'emitted' })
    const rows = [
      open,
      flash({ dedupeKey: 'b', state: 'acknowledged' }),
      flash({ dedupeKey: 'c', state: 'suppressed' }),
    ]
    expect(summarizeFlash(rows, NOW)).toEqual({
      open: [open],
      budgetUsedThisMonth: 2,
      budgetMonthly: 4,
    })
  })
})

const parisClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Paris',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

describe('Flash quiet hours (22:00-07:30 Paris)', () => {
  it('sends at once in the day and for a critical Flash', () => {
    expect(quietHoursRelease(new Date('2026-10-21T10:00:00Z'), 'important')).toBeNull()
    // 07:30 and 21:59 Paris (UTC+2 in October before the change).
    expect(quietHoursRelease(new Date('2026-10-21T05:30:00Z'), 'info')).toBeNull()
    expect(quietHoursRelease(new Date('2026-10-21T19:59:59Z'), 'info')).toBeNull()
    expect(quietHoursRelease(new Date('2026-10-21T21:00:00Z'), 'critical')).toBeNull()
    expect(quietHoursRelease(new Date('2026-01-15T02:00:00Z'), 'critical')).toBeNull()
  })

  it('holds a non-critical Flash until 07:30 Paris', () => {
    // 22:00 CEST -> 07:30 CEST the next day.
    expect(quietHoursRelease(new Date('2026-07-01T20:00:00Z'), 'important')).toEqual(
      new Date('2026-07-02T05:30:00Z')
    )
    // 03:10:45 CET -> 07:30:00 CET.
    expect(quietHoursRelease(new Date('2026-01-15T02:10:45Z'), 'info')).toEqual(
      new Date('2026-01-15T06:30:00Z')
    )
    // 07:29 CET -> 07:30 CET.
    expect(quietHoursRelease(new Date('2026-01-15T06:29:00Z'), 'info')).toEqual(
      new Date('2026-01-15T06:30:00Z')
    )
  })

  it('releases at 07:30 Paris on the nights the clock changes', () => {
    // 25 October 2026, 03:00 CEST -> 02:00 CET: was released at 06:30 CET, inside quiet hours.
    expect(quietHoursRelease(new Date('2026-10-24T22:30:00Z'), 'important')).toEqual(
      new Date('2026-10-25T06:30:00Z')
    )
    expect(quietHoursRelease(new Date('2026-10-24T20:30:00Z'), 'important')).toEqual(
      new Date('2026-10-25T06:30:00Z')
    )
    // 28 March 2027, 02:00 CET -> 03:00 CEST: was released at 08:30 CEST.
    expect(quietHoursRelease(new Date('2027-03-27T23:30:00Z'), 'important')).toEqual(
      new Date('2027-03-28T05:30:00Z')
    )
  })

  it('always lands on 07:30:00 Paris, after now and within one night, across both changes', () => {
    const windows = [
      ['2026-10-22T00:00:00Z', '2026-10-28T00:00:00Z'],
      ['2027-03-25T00:00:00Z', '2027-03-31T00:00:00Z'],
    ] as const
    for (const [from, to] of windows) {
      for (let time = Date.parse(from); time < Date.parse(to); time += 7 * 60_000 + 13_000) {
        const now = new Date(time)
        const release = quietHoursRelease(now, 'info')
        if (!release) continue
        expect([now.toISOString(), parisClock.format(release)]).toEqual([
          now.toISOString(),
          '07:30:00',
        ])
        expect(release.getTime()).toBeGreaterThan(now.getTime())
        expect(release.getTime() - now.getTime()).toBeLessThanOrEqual(10.5 * 3_600_000)
      }
    }
  })
})

describe('Flash notification text (P1)', () => {
  it('names the class, wrapper, deadline and short episode id, never an amount or a name', () => {
    const text = flashNotificationText(
      {
        action: 'REDUCE',
        wrapper: 'CTO',
        flash: { flashClass: 'RISK', deadline: '2026-12-31' },
      },
      '3f2a9c1d-7e44-4b5e-9a0b-0c1d2e3f4a5b'
    )
    expect(text).toBe(
      '[FLASH · RISQUE · CTO] Réduction recommandée : une ligne dépasse son plafond de concentration. À faire avant le 31/12/2026. Détail dans Finance-OS (épisode 3f2a9c1d).'
    )
  })

  it('writes a cancellation, a missing wrapper and an unknown action safely', () => {
    expect(
      flashNotificationText(
        { action: 'CANCEL', wrapper: null, flash: { flashClass: 'CANCEL', deadline: null } },
        'demo-202'
      )
    ).toBe(
      '[FLASH · ANNULATION · PATRIMOINE] Ne faites pas ce qui était prévu : la décision précédente est caduque. Détail dans Finance-OS (épisode demo-202).'
    )
    expect(
      flashNotificationText({ action: 'SOMETHING_NEW', wrapper: 'LDDS', flash: null }, 'ep')
    ).toBe(
      '[FLASH · DÉCISION · LIVRETS] Une décision demande votre attention. Détail dans Finance-OS (épisode ep).'
    )
  })
})
