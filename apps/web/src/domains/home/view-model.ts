import { addDays, isoWeekday } from '@finance-os/home'
import type {
  HomeDailyPoint,
  HomeEnergyOverview,
  HomeFreshness,
  HomeIntegration,
  HomeIntegrationState,
  HomeMonth,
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
  // Same states as `packages/home/src/status.ts` (DETAIL). `auth_required` also covers a
  // refused token, hence both words. `broken` says configuration only: the provider's own
  // "contrat" means the data contract and would read as the electricity supply contract here.
  auth_required: { label: 'Consentement ou jeton à renouveler', tone: 'negative' },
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

/**
 * One compact status line for the page header: the integration when it needs attention,
 * otherwise the freshness of the data ("À jour au 6 déc.").
 */
export const statusLine = (overview: HomeEnergyOverview): { label: string; tone: Tone } => {
  const { state } = overview.integration
  if (state !== 'healthy' && state !== 'demo') return integrationCopy(state)
  const { freshness } = overview
  return freshness.state === 'fresh' && freshness.latestDay
    ? { label: `À jour au ${formatDayShort(freshness.latestDay)}`, tone: 'positive' }
    : freshnessCopy(freshness)
}

/* ----------------------------------------------------------------- history */

/** Share of measured days a comparison baseline needs before a change is shown. */
export const MIN_COVERAGE = 0.8

const hasValue = (point: HomeDailyPoint) => point.energyWh !== null

/** A drawn day. `before` marks a lead-in day before the first reading: not a missing day. */
export type HistoryPoint = HomeDailyPoint & { before: boolean }

/**
 * The days worth drawing: at most the last `maxDays`, and never further back than `leadIn`
 * days before the first reading. A meter with 42 days of history has no missing year behind
 * it, so the charts start where the data starts.
 */
export const historyWindow = (
  points: readonly HomeDailyPoint[],
  maxDays: number,
  leadIn = 0
): HistoryPoint[] => {
  const first = points.findIndex(hasValue)
  if (first < 0) return []
  const start = Math.max(0, points.length - maxDays, first - leadIn)
  return points.slice(start).map((point, index) => ({ ...point, before: start + index < first }))
}

/** Measured share of the `length` days that end on `end` (inclusive). */
export const coverage = (points: readonly HomeDailyPoint[], end: string, length: number) => {
  const from = addDays(end, -(length - 1))
  let measured = 0
  for (const point of points) {
    if (point.day >= from && point.day <= end && hasValue(point)) measured += 1
  }
  return measured / length
}

/** Days of `month` that could be measured by `latestDay` (all of them once it is over). */
const elapsedDays = (month: HomeMonth, latestDay: string | null) => {
  const current = latestDay?.slice(0, 7) ?? null
  if (current === null || current > month.month) return month.daysInMonth
  return current < month.month ? 0 : Number(latestDay?.slice(8, 10))
}

/**
 * Month-over-month change of the daily average, only when both months are measured enough
 * (`MIN_COVERAGE`): a change against a half-empty month is noise, not information.
 */
export const comparableMomBp = (
  months: readonly HomeMonth[],
  index: number,
  latestDay: string | null
): number | null => {
  const month = months[index]
  const previous = months[index - 1]
  if (!month || !previous || month.momChangeBp === null) return null
  const covered = (candidate: HomeMonth) => {
    const elapsed = elapsedDays(candidate, latestDay)
    return elapsed > 0 && candidate.daysMeasured / elapsed >= MIN_COVERAGE
  }
  return covered(month) && covered(previous) ? month.momChangeBp : null
}

/** Whole kWh without unit, for chart labels ("531"). */
export const formatKwhNumber = (wh: number) => kwhCompactFormat.format(Math.round(wh / 1000))

/* ---------------------------------------------------------------- heatmap */

export type HeatCell = {
  day: string
  /** 0 = no value, 1..5 = quintile of the window. */
  level: 0 | 1 | 2 | 3 | 4 | 5
  point: HistoryPoint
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

/**
 * Monday-first weeks for a calendar heatmap: the last `days` points at most, starting on the
 * Monday of the first reading's week (a lead-in of at most six days, never a year of blanks).
 */
export const buildHeatmapWeeks = (points: readonly HomeDailyPoint[], days = 364): HeatWeek[] => {
  const first = points.find(hasValue)
  const window = historyWindow(points, days, first ? isoWeekday(first.day) : 0)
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
  averageLabel: string
  averageValue: string
  /** A change against the previous 30 days, or `Historique insuffisant` when that window is mostly empty. */
  trendLabel: string | null
  monthValue: string
  monthHint: string | null
  costValue: string
  costHint: string
}

export const buildHomeSummary = (overview: HomeEnergyOverview): HomeSummary => {
  const { latest, stats, cost, freshness, days } = overview
  const currentMonth = overview.months.at(-1) ?? null
  const yesterdayIsLatest = latest.day !== null && latest.day === freshness.expectedLatestDay
  const delta =
    latest.energyWh !== null && latest.previousEnergyWh !== null
      ? latest.energyWh - latest.previousEnergyWh
      : null
  const last30 = latest.day ? coverage(days, latest.day, 30) : 0
  const previous30 = latest.day ? coverage(days, addDays(latest.day, -30), 30) : 0
  const averageDays = Math.round(last30 * 30)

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
    // The window says how many days the average covers when the history is short.
    averageLabel:
      last30 >= MIN_COVERAGE || averageDays === 0
        ? 'Moyenne 30 jours'
        : `Moyenne ${averageDays} ${averageDays === 1 ? 'jour' : 'jours'}`,
    averageValue: formatKwh(stats.dailyAverage30Wh),
    // More electricity is not "bad" in itself: the trend stays neutral, the sign carries it.
    trendLabel:
      stats.trendChangeBp === null
        ? null
        : last30 >= MIN_COVERAGE && previous30 >= MIN_COVERAGE
          ? `${formatChangeBp(stats.trendChangeBp)} vs 30 jours précédents`
          : 'Historique insuffisant',
    monthValue: currentMonth ? formatKwh(currentMonth.energyWh) : UNAVAILABLE,
    monthHint: currentMonth
      ? `${currentMonth.daysMeasured} jours sur ${currentMonth.daysInMonth}`
      : null,
    costValue:
      cost.state === 'missing_tariff' ? 'Tarif manquant' : formatEuros(cost.monthToDateMicroEur),
    costHint:
      cost.state === 'missing_tariff'
        ? 'Ajoutez un tarif'
        : cost.splitAssumed
          ? 'HP et HC supposés'
          : cost.last30DaysMicroEur === null
            ? 'Estimation'
            : `30 jours : ${formatEuros(cost.last30DaysMicroEur)}`,
  }
}
