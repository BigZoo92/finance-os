import { addDays, isoWeekday } from '@finance-os/home'
import type {
  HomeDailyPoint,
  HomeEnergyOverview,
  HomeFreshness,
  HomeIntegration,
  HomeIntegrationState,
} from '@finance-os/home/contracts'

/**
 * Pure view model of the Maison page. Display conversions only (integer Wh
 * and micro-euros in, French strings out): nothing here is stored. Unknown
 * values render as unavailable, never as zero.
 */

export const UNAVAILABLE = 'Indisponible'

const kwhFormat = new Intl.NumberFormat('fr-FR', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
})
const kwhCompactFormat = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 })
const euroFormat = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' })
const percentFormat = new Intl.NumberFormat('fr-FR', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
})
const wattFormat = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 })

export const formatKwh = (wh: number | null | undefined) =>
  wh === null || wh === undefined
    ? UNAVAILABLE
    : `${kwhFormat.format(Math.round(wh / 100) / 10)} kWh`

/** Whole kWh for large totals (months). */
export const formatKwhCompact = (wh: number | null | undefined) =>
  wh === null || wh === undefined
    ? UNAVAILABLE
    : `${kwhCompactFormat.format(Math.round(wh / 1000))} kWh`

export const formatEuros = (micro: number | null | undefined) =>
  micro === null || micro === undefined
    ? UNAVAILABLE
    : euroFormat.format(Math.round(micro / 10_000) / 100)

export const formatWatts = (watts: number) => `${wattFormat.format(watts)} W`

/** Basis points as a signed percentage with an explicit + or − sign. */
export const formatChangeBp = (bp: number | null | undefined) => {
  if (bp === null || bp === undefined) return UNAVAILABLE
  const sign = bp > 0 ? '+' : bp < 0 ? '−' : ''
  return `${sign}${percentFormat.format(Math.abs(bp) / 100)} %`
}

const dayShort = new Intl.DateTimeFormat('fr-FR', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
})
const dayLong = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
})
const monthLong = new Intl.DateTimeFormat('fr-FR', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
})
const monthShort = new Intl.DateTimeFormat('fr-FR', { month: 'short', timeZone: 'UTC' })
const instantFormat = new Intl.DateTimeFormat('fr-FR', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Europe/Paris',
})

const dayDate = (day: string) => new Date(`${day}T00:00:00Z`)

export const formatDayShort = (day: string) => dayShort.format(dayDate(day))
export const formatDayLong = (day: string) => dayLong.format(dayDate(day))
export const formatMonthLong = (month: string) =>
  monthLong.format(new Date(`${month}-01T00:00:00Z`))
export const formatMonthShort = (month: string) =>
  monthShort.format(new Date(`${month}-01T00:00:00Z`))
const dayShortYear = new Intl.DateTimeFormat('fr-FR', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
})

/**
 * Tariff validity: `effectiveTo` is the next version's start (exclusive), so the shown end is
 * the day before. The year is written once when both ends share it, on both ends otherwise.
 */
export const formatTariffPeriod = (from: string, effectiveTo: string | null) => {
  if (effectiveTo === null) return `${dayShortYear.format(dayDate(from))}, en cours`
  const last = addDays(effectiveTo, -1)
  if (last <= from) return dayShortYear.format(dayDate(from))
  const start =
    last.slice(0, 4) === from.slice(0, 4)
      ? dayShort.format(dayDate(from))
      : dayShortYear.format(dayDate(from))
  return `${start} au ${dayShortYear.format(dayDate(last))}`
}

const tickFormat = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 })

/** Power axis tick in watts: "1,5 k" from 1 000 W. */
export const formatPowerTick = (watts: number) =>
  watts >= 1000 ? `${tickFormat.format(watts / 1000)} k` : tickFormat.format(watts)

export const taxLinesLabel = (count: number) =>
  count === 0 ? 'aucune ligne de taxe' : `${count} ${count === 1 ? 'ligne' : 'lignes'} de taxe`

export const formatInstant = (iso: string | null) =>
  iso === null ? UNAVAILABLE : instantFormat.format(new Date(iso))

export type Tone = 'positive' | 'negative' | 'attention' | 'neutral'

const INTEGRATION_COPY: Record<HomeIntegrationState, { label: string; tone: Tone }> = {
  demo: { label: 'Démonstration', tone: 'neutral' },
  disabled: { label: 'Désactivée', tone: 'neutral' },
  not_configured: { label: 'Non configuré', tone: 'neutral' },
  never_synced: { label: 'Première synchro en attente', tone: 'neutral' },
  healthy: { label: 'Connectée', tone: 'positive' },
  delayed: { label: 'Publication en retard', tone: 'attention' },
  degraded: { label: 'Synchro en échec', tone: 'attention' },
  unavailable: { label: 'Service indisponible', tone: 'negative' },
  auth_required: { label: 'Consentement à renouveler', tone: 'negative' },
  broken: { label: 'Configuration à corriger', tone: 'negative' },
}

export const integrationCopy = (state: HomeIntegrationState) => INTEGRATION_COPY[state]

export const freshnessCopy = (freshness: HomeFreshness): { label: string; tone: Tone } => {
  switch (freshness.state) {
    case 'fresh':
      return { label: 'À jour', tone: 'positive' }
    case 'delayed':
      return {
        label:
          freshness.delayDays === 1
            ? 'En retard de 1 jour'
            : `En retard de ${freshness.delayDays ?? 0} jours`,
        tone: 'attention',
      }
    case 'stale':
      return { label: `Données anciennes (${freshness.delayDays ?? 0} jours)`, tone: 'negative' }
    default:
      return { label: 'Aucune donnée', tone: 'neutral' }
  }
}

export const refreshHint = (refresh: HomeIntegration['manualRefresh']): string | null => {
  if (refresh.allowed) return null
  switch (refresh.reason) {
    case 'pending':
      return 'Demande en attente du prochain passage'
    case 'cooldown':
      return refresh.nextAllowedAt
        ? `Possible à partir du ${formatInstant(refresh.nextAllowedAt)}`
        : 'Patientez avant une nouvelle demande'
    case 'demo':
      return 'Indisponible en démo'
    default:
      return 'Intégration non configurée'
  }
}

/* ---------------------------------------------------------------- heatmap */

export type HeatCell = {
  day: string
  /** 0 = no value, 1..5 = quintile of the window. */
  level: 0 | 1 | 2 | 3 | 4 | 5
  point: HomeDailyPoint
}

export type HeatWeek = { start: string; cells: Array<HeatCell | null> }

/** Quintile thresholds of the measured values in the window (integer Wh). */
export const heatThresholds = (points: readonly HomeDailyPoint[]) => {
  const values = points
    .map(point => point.energyWh)
    .filter((value): value is number => value !== null)
    .sort((a, b) => a - b)
  if (values.length === 0) return []
  return [1, 2, 3, 4].map(
    q => values[Math.min(values.length - 1, Math.floor((values.length * q) / 5))] ?? 0
  )
}

const levelOf = (value: number | null, thresholds: readonly number[]): HeatCell['level'] => {
  if (value === null) return 0
  let level = 1
  for (const threshold of thresholds) if (value >= threshold) level += 1
  return Math.min(5, level) as HeatCell['level']
}

/** Monday-first weeks for a calendar heatmap over the last `days` points. */
export const buildHeatmapWeeks = (points: readonly HomeDailyPoint[], days = 364): HeatWeek[] => {
  const window = points.slice(-days)
  const thresholds = heatThresholds(window)
  const weeks: HeatWeek[] = []
  let current: HeatWeek | null = null
  for (const point of window) {
    const weekday = isoWeekday(point.day)
    if (current === null || weekday === 0) {
      current = { start: point.day, cells: Array.from({ length: 7 }, () => null) }
      weeks.push(current)
    }
    current.cells[weekday] = { day: point.day, level: levelOf(point.energyWh, thresholds), point }
  }
  return weeks
}

/* ----------------------------------------------------------------- summary */

export type HomeSummary = {
  latestLabel: string
  latestValue: string
  latestHint: string | null
  averageValue: string
  trendLabel: string | null
  trendTone: Tone
  monthValue: string
  monthHint: string | null
  costValue: string
  costHint: string
  incompleteNotes: string[]
}

export const buildHomeSummary = (overview: HomeEnergyOverview): HomeSummary => {
  const { latest, stats, cost, freshness } = overview
  const currentMonth = overview.months.at(-1) ?? null
  const yesterdayIsLatest = latest.day !== null && latest.day === freshness.expectedLatestDay
  const delta =
    latest.energyWh !== null && latest.previousEnergyWh !== null
      ? latest.energyWh - latest.previousEnergyWh
      : null
  const notes: string[] = []
  if (freshness.missingDaysLast90.length > 0) {
    const count = freshness.missingDaysLast90.length
    notes.push(
      count === 1 ? '1 jour manquant sur 90 jours' : `${count} jours manquants sur 90 jours`
    )
  }
  if (freshness.correctedDaysLast90 > 0) {
    const count = freshness.correctedDaysLast90
    notes.push(count === 1 ? '1 jour corrigé par Enedis' : `${count} jours corrigés par Enedis`)
  }
  if (cost.splitAssumed) notes.push('Répartition HP et HC supposée sans courbe de charge')

  return {
    latestLabel:
      latest.day === null
        ? 'Dernier jour'
        : yesterdayIsLatest
          ? 'Hier'
          : formatDayShort(latest.day),
    latestValue: formatKwh(latest.energyWh),
    latestHint:
      delta === null ? null : `${delta >= 0 ? '+' : '−'}${formatKwh(Math.abs(delta))} vs la veille`,
    averageValue: formatKwh(stats.dailyAverage30Wh),
    trendLabel:
      stats.trendChangeBp === null
        ? null
        : `${formatChangeBp(stats.trendChangeBp)} vs 30 jours précédents`,
    // More electricity is not "bad" in itself: the trend stays neutral, the sign carries it.
    trendTone: 'neutral',
    monthValue: currentMonth ? formatKwh(currentMonth.energyWh) : UNAVAILABLE,
    monthHint: currentMonth
      ? `${currentMonth.daysMeasured} jours mesurés sur ${currentMonth.daysInMonth}`
      : null,
    costValue:
      cost.state === 'missing_tariff' ? 'Tarif manquant' : formatEuros(cost.monthToDateMicroEur),
    costHint:
      cost.state === 'missing_tariff'
        ? 'Ajoutez un tarif pour estimer'
        : 'Estimation du mois en cours',
    incompleteNotes: notes,
  }
}
