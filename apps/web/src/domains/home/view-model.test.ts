import { buildDemoHomeOverview } from '@finance-os/home/demo'
import { describe, expect, it } from 'vitest'
import { buildTariffInput, emptyTariffDraft } from './tariff-form'
import {
  buildHeatmapWeeks,
  buildHomeSummary,
  formatChangeBp,
  formatEuros,
  formatKwh,
  formatPowerTick,
  formatTariffPeriod,
  freshnessCopy,
  integrationCopy,
  refreshHint,
  taxLinesLabel,
  UNAVAILABLE,
} from './view-model'

const FORBIDDEN_COPY = /[·—;]/

describe('home view model', () => {
  it('formats exact units and never turns unknown into zero', () => {
    expect(formatKwh(12_345).replace(/\s/g, ' ')).toBe('12,3 kWh')
    expect(formatKwh(null)).toBe(UNAVAILABLE)
    expect(formatEuros(2_500_000).replace(/\s/g, ' ')).toBe('2,50 €')
    expect(formatEuros(null)).toBe(UNAVAILABLE)
    expect(formatChangeBp(420).replace(/\s/g, ' ')).toBe('+4,2 %')
    expect(formatChangeBp(-310).startsWith('−')).toBe(true)
    expect(formatChangeBp(null)).toBe(UNAVAILABLE)
  })

  it('summarizes the demo overview with estimate labels and incomplete notes', () => {
    const summary = buildHomeSummary(buildDemoHomeOverview())
    expect(summary.latestLabel).toBe('Hier')
    expect(summary.costHint).toBe('Estimation du mois en cours')
    expect(summary.incompleteNotes).toEqual([
      '1 jour manquant sur 90 jours',
      '1 jour corrigé par Enedis',
      'Répartition HP et HC supposée sans courbe de charge',
    ])
  })

  it('builds Monday-first heatmap weeks with missing and pending cells at level 0', () => {
    const overview = buildDemoHomeOverview()
    const weeks = buildHeatmapWeeks(overview.days)
    const cells = weeks.flatMap(week => week.cells).filter(cell => cell !== null)
    expect(cells).toHaveLength(364)
    expect(cells.find(cell => cell.day === '2026-11-18')?.level).toBe(0)
    expect(
      new Set(cells.filter(cell => cell.point.energyWh !== null).map(cell => cell.level))
    ).toEqual(new Set([1, 2, 3, 4, 5]))
  })

  it('keeps every user-facing label free of forbidden punctuation', () => {
    const labels = [
      ...(
        [
          'demo',
          'disabled',
          'not_configured',
          'never_synced',
          'healthy',
          'delayed',
          'degraded',
          'unavailable',
          'auth_required',
          'broken',
        ] as const
      ).map(state => integrationCopy(state).label),
      freshnessCopy({
        state: 'delayed',
        latestDay: '2026-12-05',
        expectedLatestDay: '2026-12-06',
        delayDays: 2,
        missingDaysLast90: [],
        correctedDaysLast90: 0,
      }).label,
      refreshHint({
        allowed: false,
        reason: 'cooldown',
        nextAllowedAt: '2026-12-07T10:30:00.000Z',
      }) ?? '',
      refreshHint({ allowed: false, reason: 'pending', nextAllowedAt: null }) ?? '',
      ...buildHomeSummary(buildDemoHomeOverview()).incompleteNotes,
    ]
    for (const label of labels) expect(label).not.toMatch(FORBIDDEN_COPY)
  })
})

describe('tariff form', () => {
  it('converts euros to exact micro-euros and percents to basis points', () => {
    const result = buildTariffInput({
      ...emptyTariffDraft('2026-02-01'),
      label: 'Mon contrat',
      option: 'hphc',
      subscribedPowerKva: '9',
      subscriptionEurPerMonth: '16,70',
      peakPriceEurPerKwh: '0,2190',
      offPeakPriceEurPerKwh: '0.165',
      fallbackOffPeakSharePct: '35',
      taxes: [{ label: 'TVA', kind: 'percent', value: '20' }],
    })
    expect(result).toEqual({
      ok: true,
      value: {
        label: 'Mon contrat',
        effectiveFrom: '2026-02-01',
        option: 'hphc',
        subscribedPowerKva: 9,
        subscriptionMicroEurPerMonth: 16_700_000,
        basePriceMicroEurPerKwh: null,
        peakPriceMicroEurPerKwh: 219_000,
        offPeakPriceMicroEurPerKwh: 165_000,
        offPeakWindows: [{ start: '22:00', end: '06:00' }],
        fallbackOffPeakShareBp: 3_500,
        taxes: [{ label: 'TVA', kind: 'percent', value: 2_000 }],
      },
    })
  })

  it('reports field errors instead of sending a guess', () => {
    const result = buildTariffInput({
      ...emptyTariffDraft('2026-02-01'),
      label: 'X',
      basePriceEurPerKwh: 'abc',
    })
    expect(result).toMatchObject({
      ok: false,
      errors: {
        basePriceEurPerKwh: 'Montant invalide',
        subscriptionEurPerMonth: 'Montant invalide',
      },
    })
  })
})

describe('home copy', () => {
  const plain = (text: string) => text.replace(/\s/g, ' ')

  it('shows a tariff period with its inclusive end and the years', () => {
    // `effectiveTo` is the next version's start (exclusive).
    expect(plain(formatTariffPeriod('2024-11-01', '2026-02-01'))).toBe(
      '1 nov. 2024 au 31 janv. 2026'
    )
    expect(plain(formatTariffPeriod('2026-02-01', '2026-06-01'))).toBe('1 févr. au 31 mai 2026')
    expect(plain(formatTariffPeriod('2026-02-01', '2026-02-02'))).toBe('1 févr. 2026')
    expect(plain(formatTariffPeriod('2026-02-01', null))).toBe('1 févr. 2026, en cours')
    expect(formatTariffPeriod('2025-12-01', '2026-01-01')).not.toMatch(FORBIDDEN_COPY)
  })

  it('formats power axis ticks in French', () => {
    expect(plain(formatPowerTick(1_500))).toBe('1,5 k')
    expect(plain(formatPowerTick(2_000))).toBe('2 k')
    expect(plain(formatPowerTick(500))).toBe('500')
    expect(plain(formatPowerTick(0))).toBe('0')
  })

  it('pluralizes tax lines', () => {
    expect(taxLinesLabel(0)).toBe('aucune ligne de taxe')
    expect(taxLinesLabel(1)).toBe('1 ligne de taxe')
    expect(taxLinesLabel(3)).toBe('3 lignes de taxe')
  })
})
