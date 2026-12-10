import type { HomeEnergyOverview, HomeTariffList } from '@finance-os/home/contracts'
import { css, cva } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { Button, Status } from '@finance-os/ui/components'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { lazy, Suspense, useState } from 'react'
import { PageHeader } from '@/components/surfaces/page-header'
import { Panel } from '@/components/surfaces/panel'
import { UnavailableState } from '@/components/surfaces/unavailable-state'
import type { AuthMode } from '@/features/auth-types'
import { NotConfiguredState, ProvenanceBadge } from '../../shared/provenance'
import { postHomeRefresh } from '../api'
import { homeOverviewQueryOptions, homeQueryKeys, homeTariffsQueryOptions } from '../query-options'
import {
  buildHomeSummary,
  comparableMomBp,
  formatChangeBp,
  formatDayLong,
  formatDayShort,
  formatEuros,
  formatInstant,
  formatKwh,
  formatKwhCompact,
  formatMonthLong,
  formatWatts,
  historyWindow,
  integrationCopy,
  refreshHint,
  statusLine,
} from '../view-model'
import { DailyTrend } from './daily-trend'
import { EnergyHeatmap } from './energy-heatmap'
import { IntradayCurve } from './intraday-curve'
import { MonthlyBars } from './monthly-bars'

// The tariff panel (table, form and mutations) sits below the fold in its own chunk, which
// keeps the Maison route chunk within its budget.
const TariffPanel = lazy(() =>
  import('./tariff-panel').then(module => ({ default: module.TariffPanel }))
)

/**
 * Maison: electricity cockpit. One overview query drives the page; each panel renders its
 * own empty and degraded state, and a missing source shows `Non configuré` without ever
 * falling back to fixtures. Essentials first: four figures, then the days, the months and
 * the load curve, each chart with its table.
 */

/* ------------------------------------------------------------------ figures */

const statGrid = css({
  display: 'grid',
  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  gap: '1px',
  overflow: 'hidden',
  rounded: 'surface',
  borderWidth: '1px',
  borderColor: 'border/60',
  bg: 'border/60',
  lg: { gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' },
})
const statCell = css({
  display: 'grid',
  alignContent: 'start',
  gap: '1.5',
  minW: '0',
  bg: 'card',
  px: '4',
  py: '3.5',
  md: { px: '5', py: '4.5' },
})
const statValue = cva({
  base: {
    display: 'flex',
    alignItems: 'baseline',
    gap: '1',
    minH: '8',
    fontFamily: 'mono',
    fontWeight: 'medium',
    letterSpacing: '-0.02em',
    lineHeight: '1',
    fontSize: '26px',
    md: { fontSize: '32px' },
    '& small': { fontSize: 'sm', letterSpacing: '0', color: 'muted.foreground' },
  },
  variants: {
    tone: { plain: { color: 'foreground' }, warning: { color: 'warning', fontSize: 'lg' } },
  },
})
const statHint = css({ textStyle: 'xs', color: 'muted.foreground', truncate: true })
const shimmer = css({
  h: '8',
  w: '28',
  rounded: 'tile',
  bgImage:
    'linear-gradient(90deg, {colors.muted} 0%, oklch(from {colors.muted} calc(l + 0.05) c h) 50%, {colors.muted} 100%)',
  backgroundSize: '200% 100%',
  animation: 'shimmer 1.8s ease-in-out infinite',
})

/** "22,1 kWh" as a large number with a small unit. */
const UNIT = /^(.+?)[\s  ](kWh|€)$/

function Stat({
  label,
  value,
  hint,
  tone = 'plain',
}: {
  label: string
  value?: string
  hint?: string | null
  tone?: 'plain' | 'warning'
}) {
  const parts = value ? UNIT.exec(value) : null
  return (
    <div className={statCell}>
      <styled.p textStyle="microLabel" color="muted.foreground">
        {label}
      </styled.p>
      {value === undefined ? (
        <div className={shimmer} aria-hidden="true" />
      ) : (
        <p className={statValue({ tone })}>
          {parts ? (
            <>
              {parts[1]}
              <small>{parts[2]}</small>
            </>
          ) : (
            value
          )}
        </p>
      )}
      <p className={statHint}>{hint ?? ' '}</p>
    </div>
  )
}

const STAT_LABELS = ['Hier', 'Moyenne 30 jours', 'Ce mois', 'Coût estimé du mois']

function Stats({ overview }: { overview: HomeEnergyOverview | undefined }) {
  if (!overview) {
    return (
      <div className={statGrid} aria-busy="true">
        {STAT_LABELS.map(label => (
          <Stat key={label} label={label} />
        ))}
      </div>
    )
  }
  const summary = buildHomeSummary(overview)
  return (
    <div className={statGrid}>
      <Stat label={summary.latestLabel} value={summary.latestValue} hint={summary.latestHint} />
      <Stat label={summary.averageLabel} value={summary.averageValue} hint={summary.trendLabel} />
      <Stat label="Ce mois" value={summary.monthValue} hint={summary.monthHint} />
      <Stat
        label="Coût estimé du mois"
        value={summary.costValue}
        hint={summary.costHint}
        tone={overview.cost.state === 'missing_tariff' ? 'warning' : 'plain'}
      />
    </div>
  )
}

/* ------------------------------------------------------------------- tables */

const table = css({
  w: 'full',
  minW: '480px',
  textStyle: 'sm',
  borderCollapse: 'collapse',
  '& th, & td': {
    py: '1.5',
    pr: '3',
    textAlign: 'left',
    borderBottomWidth: '1px',
    borderColor: 'border/50',
  },
  '& thead th': { textStyle: 'microLabel', color: 'muted.foreground', fontWeight: 'normal' },
  '& td[data-numeric]': {
    fontFamily: 'mono',
    fontVariantNumeric: 'tabular-nums',
    textAlign: 'right',
  },
})
const detailsSummary = css({
  display: 'inline-flex',
  alignItems: 'center',
  minH: '8',
  mt: '1',
  cursor: 'pointer',
  textStyle: 'xs',
  color: 'muted.foreground',
  _hover: { color: 'foreground' },
})

/** A chart's table view, closed by default. `numeric` flags the right-aligned columns. */
function TableDetails({
  summary,
  caption,
  head,
  numeric,
  rows,
}: {
  summary: string
  caption: string
  head: readonly string[]
  numeric: readonly boolean[]
  rows: ReadonlyArray<readonly [key: string, ...cells: string[]]>
}) {
  return (
    <details>
      <summary className={detailsSummary}>{summary}</summary>
      <styled.div overflowX="auto" mt="2">
        <table className={table}>
          <caption className={css({ srOnly: true })}>{caption}</caption>
          <thead>
            <tr>
              {head.map(label => (
                <th key={label} scope="col">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(([key, first, ...cells]) => (
              <tr key={key}>
                <th scope="row">{first}</th>
                {cells.map((value, column) => (
                  <td
                    key={head[column + 1]}
                    {...(numeric[column + 1] ? { 'data-numeric': '' } : {})}
                  >
                    {value}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </styled.div>
    </details>
  )
}

const STATUS_LABEL = {
  measured: 'Mesuré',
  corrected: 'Corrigé',
  missing: 'Manquant',
  pending: 'Non publié',
} as const

function DailyTable({ overview }: { overview: HomeEnergyOverview }) {
  const rows = historyWindow(overview.days, 31)
    .filter(day => !day.before)
    .reverse()
    .map(
      day =>
        [
          day.day,
          formatDayShort(day.day),
          formatKwh(day.energyWh),
          STATUS_LABEL[day.status],
          formatEuros(day.costMicroEur),
        ] as const
    )
  return (
    <TableDetails
      summary={`Voir les ${rows.length} derniers jours`}
      caption="Consommation quotidienne"
      head={['Jour', 'Énergie', 'État', 'Coût estimé']}
      numeric={[false, true, false, true]}
      rows={rows}
    />
  )
}

function MonthlyTable({ overview }: { overview: HomeEnergyOverview }) {
  const { months } = overview
  const latestDay = overview.freshness.latestDay
  const rows = months
    .map(
      (month, index) =>
        [
          month.month,
          formatMonthLong(month.month),
          formatKwhCompact(month.energyWh),
          `${month.daysMeasured}/${month.daysInMonth}`,
          formatKwh(month.dailyAverageWh),
          formatChangeBp(comparableMomBp(months, index, latestDay)),
          formatEuros(month.costMicroEur),
        ] as const
    )
    .reverse()
    .slice(0, 24)
  return (
    <TableDetails
      summary="Voir le tableau des mois"
      caption="Consommation et coût estimé par mois"
      head={['Mois', 'Total', 'Jours', 'Moyenne par jour', 'Sur un mois', 'Coût estimé']}
      numeric={[false, true, true, true, true, true]}
      rows={rows}
    />
  )
}

function HourlyTable({ intraday }: { intraday: NonNullable<HomeEnergyOverview['intraday']> }) {
  const hours = new Map<string, { sum: number; count: number; offPeak: number }>()
  for (const point of intraday.points) {
    const hour = point.localStart.slice(0, 2)
    const entry = hours.get(hour) ?? { sum: 0, count: 0, offPeak: 0 }
    entry.sum += point.averagePowerW
    entry.count += 1
    if (point.period === 'off_peak') entry.offPeak += 1
    hours.set(hour, entry)
  }
  const rows = [...hours].map(
    ([hour, entry]) =>
      [
        hour,
        `${hour}h`,
        formatWatts(Math.round(entry.sum / entry.count)),
        entry.offPeak * 2 >= entry.count ? 'Heures creuses' : 'Heures pleines',
      ] as const
  )
  return (
    <TableDetails
      summary="Voir les valeurs par heure"
      caption="Puissance moyenne par heure"
      head={['Heure', 'Puissance moyenne', 'Période']}
      numeric={[false, true, false]}
      rows={rows}
    />
  )
}

/* ------------------------------------------------------------------- states */

function IntegrationAlert({ overview }: { overview: HomeEnergyOverview }) {
  const { integration } = overview
  const state = integration.state
  if (
    state !== 'auth_required' &&
    state !== 'broken' &&
    state !== 'unavailable' &&
    state !== 'degraded'
  )
    return null
  // `broken` (status.ts: InvalidConfiguration or SchemaChanged) names both causes.
  const detail =
    state === 'auth_required'
      ? integration.lastErrorCode === 'ConsentExpired'
        ? 'Le consentement Enedis a expiré. Renouvelez-le sur Conso API puis mettez à jour le jeton.'
        : 'Jeton refusé ou consentement retiré. Vérifiez le jeton et le PRM.'
      : state === 'broken'
        ? 'Configuration du worker ou format Enedis à vérifier. Les dernières données reçues restent affichées.'
        : 'Conso API ne répond pas. Les dernières données restent affichées, une nouvelle tentative est prévue.'
  return (
    <Panel
      tone={state === 'degraded' ? 'warning' : 'negative'}
      title={integrationCopy(state).label}
      description={detail}
    >
      <styled.p textStyle="xs" color="muted.foreground">
        Dernière réussite : {formatInstant(integration.lastSuccessAt)}
      </styled.p>
    </Panel>
  )
}

function RefreshAction({ overview }: { overview: HomeEnergyOverview }) {
  const queryClient = useQueryClient()
  const [queued, setQueued] = useState(false)
  const refresh = useMutation({
    mutationFn: postHomeRefresh,
    onSuccess: async result => {
      setQueued(result.ok)
      await queryClient.invalidateQueries({ queryKey: homeQueryKeys.all })
    },
  })
  const hint = queued
    ? 'Demande envoyée, synchro au prochain passage'
    : refreshHint(overview.integration.manualRefresh)
  return (
    <styled.div display="flex" alignItems="center" gap="2" flexWrap="wrap">
      {hint ? (
        <styled.span textStyle="xs" color="muted.foreground" role="status">
          {hint}
        </styled.span>
      ) : null}
      <Button
        size="sm"
        variant="outline"
        disabled={!overview.integration.manualRefresh.allowed || refresh.isPending}
        onClick={() => refresh.mutate()}
      >
        {refresh.isPending ? 'Envoi' : 'Actualiser'}
      </Button>
      {refresh.isError ? (
        <styled.span textStyle="xs" color="negative">
          Demande impossible
        </styled.span>
      ) : null}
    </styled.div>
  )
}

/**
 * One compact status line. The visitor keeps the demo provenance badge; the owner's private
 * provenance is stated to assistive tech and carried by `data-provenance`, the navbar already
 * says ADMIN.
 */
function HeaderStatus({
  mode,
  overview,
}: {
  mode: AuthMode | undefined
  overview: HomeEnergyOverview | undefined
}) {
  const line = overview ? statusLine(overview) : null
  return (
    <styled.div display="flex" gap="3" flexWrap="wrap" alignItems="center">
      {mode === 'demo' ? <ProvenanceBadge provenance="demo" /> : null}
      {mode === 'admin' ? (
        <styled.span data-provenance="private" srOnly>
          Données privées
        </styled.span>
      ) : null}
      {line ? <Status tone={line.tone} label={line.label} /> : null}
    </styled.div>
  )
}

/* --------------------------------------------------------------------- page */

const dayGrid = css({
  display: 'grid',
  gap: '6',
  alignItems: 'start',
  xl: { gridTemplateColumns: 'minmax(0, 1fr) auto' },
})
const twoColumns = css({
  display: 'grid',
  gap: '4',
  lg: { gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)' },
})
const emptyText = css({ textStyle: 'sm', color: 'muted.foreground', py: '6', textAlign: 'center' })

function EnergyBody({
  overview,
  tariffs,
  isOwner,
}: {
  overview: HomeEnergyOverview
  tariffs: HomeTariffList | undefined
  isOwner: boolean
}) {
  const hasData = overview.freshness.latestDay !== null
  const notConfigured =
    overview.integration.state === 'not_configured' || overview.integration.state === 'disabled'
  // A short history keeps the calendar beside the columns; a year of it needs the full width.
  const longHistory = historyWindow(overview.days, 400).length > 26 * 7

  return (
    <>
      <IntegrationAlert overview={overview} />
      {notConfigured && !hasData ? (
        <NotConfiguredState
          title="Électricité non configurée"
          detail="Renseignez le jeton Conso API et le PRM dans l’environnement du worker. Aucune donnée fictive n’est affichée."
        />
      ) : null}
      {hasData ? (
        <>
          <Stats overview={overview} />
          <Panel title="Par jour">
            <div className={longHistory ? css({ display: 'grid', gap: '6' }) : dayGrid}>
              <DailyTrend days={overview.days} averageWh={overview.stats.dailyAverage30Wh} />
              <EnergyHeatmap days={overview.days} />
            </div>
            <DailyTable overview={overview} />
          </Panel>
          <div className={twoColumns}>
            <Panel title="Par mois" description="Sous le mois : évolution de la moyenne par jour">
              <MonthlyBars months={overview.months} latestDay={overview.freshness.latestDay} />
              <MonthlyTable overview={overview} />
            </Panel>
            <Panel
              title="Courbe de charge"
              {...(overview.intraday ? { description: formatDayLong(overview.intraday.day) } : {})}
            >
              {overview.intraday ? (
                <>
                  <IntradayCurve intraday={overview.intraday} />
                  <HourlyTable intraday={overview.intraday} />
                </>
              ) : (
                <p className={emptyText}>
                  {overview.integration.loadCurveEnabled
                    ? 'Pas encore de courbe publiée'
                    : 'Courbe de charge non activée'}
                </p>
              )}
            </Panel>
          </div>
        </>
      ) : !notConfigured ? (
        <Panel title="Par jour">
          <p className={emptyText}>Aucune donnée reçue pour l’instant</p>
        </Panel>
      ) : null}
      {/* Same title as the panel it stands for: no jump while the chunk arrives. */}
      <Suspense
        fallback={
          <Panel title="Tarifs" minH="56">
            <div aria-busy="true" />
          </Panel>
        }
      >
        <TariffPanel versions={tariffs?.versions ?? []} isOwner={isOwner} today={overview.today} />
      </Suspense>
    </>
  )
}

export function MaisonPage({ mode }: { mode: AuthMode | undefined }) {
  const options = mode ? { mode } : {}
  const overviewQuery = useQuery(homeOverviewQueryOptions(options))
  const tariffsQuery = useQuery(homeTariffsQueryOptions(options))
  const overview = overviewQuery.data
  const isOwner = mode === 'admin'

  return (
    <styled.div display="grid" gap="5" data-domain="home">
      <PageHeader
        eyebrow="Électricité"
        title="Maison"
        status={<HeaderStatus mode={mode} overview={overview} />}
        actions={isOwner && overview ? <RefreshAction overview={overview} /> : null}
      />
      {overviewQuery.isPending ? (
        <Stats overview={undefined} />
      ) : overviewQuery.isError || !overview ? (
        <UnavailableState
          label="Données électricité indisponibles"
          onRetry={() => void overviewQuery.refetch()}
        />
      ) : (
        <EnergyBody overview={overview} tariffs={tariffsQuery.data} isOwner={isOwner} />
      )}
    </styled.div>
  )
}
