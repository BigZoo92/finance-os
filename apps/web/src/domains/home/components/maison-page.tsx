import type { HomeEnergyOverview, HomeTariffList } from '@finance-os/home/contracts'
import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { Button, Status } from '@finance-os/ui/components'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { KpiTile } from '@/components/surfaces/kpi-tile'
import { PageHeader } from '@/components/surfaces/page-header'
import { Panel } from '@/components/surfaces/panel'
import { UnavailableState } from '@/components/surfaces/unavailable-state'
import type { AuthMode } from '@/features/auth-types'
import { DemoModeBadge, NotConfiguredState, ProvenanceBadge } from '../../shared/provenance'
import { postHomeRefresh } from '../api'
import { homeOverviewQueryOptions, homeQueryKeys, homeTariffsQueryOptions } from '../query-options'
import {
  buildHomeSummary,
  formatChangeBp,
  formatDayLong,
  formatDayShort,
  formatEuros,
  formatInstant,
  formatKwh,
  formatKwhCompact,
  formatMonthLong,
  freshnessCopy,
  integrationCopy,
  refreshHint,
} from '../view-model'
import { EnergyHeatmap } from './energy-heatmap'
import { IntradayCurve } from './intraday-curve'
import { MonthlyBars } from './monthly-bars'
import { TariffPanel } from './tariff-panel'

/**
 * Maison: electricity cockpit. One overview query drives the page; each
 * panel renders its own empty and degraded state, and a missing source
 * shows `Non configuré` without ever falling back to fixtures.
 */

const kpiGrid = css({
  display: 'grid',
  gap: '3',
  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  lg: { gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' },
})
const twoColumns = css({
  display: 'grid',
  gap: '4',
  lg: { gridTemplateColumns: 'minmax(0, 3fr) minmax(0, 2fr)' },
})
const strip = css({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  rowGap: '2',
  columnGap: '5',
  borderYWidth: '1px',
  borderColor: 'border/60',
  py: '3',
  fontSize: 'xs',
  color: 'muted.foreground',
})
const stripValue = css({ color: 'foreground', fontVariantNumeric: 'tabular-nums' })
const table = css({
  w: 'full',
  minW: '520px',
  fontSize: 'sm',
  borderCollapse: 'collapse',
  '& th, & td': {
    py: '1.5',
    pr: '3',
    textAlign: 'left',
    borderBottomWidth: '1px',
    borderColor: 'border/50',
  },
  '& th': { textStyle: 'microLabel', color: 'muted.foreground', fontWeight: 'normal' },
  '& td[data-numeric]': {
    fontFamily: 'mono',
    fontVariantNumeric: 'tabular-nums',
    textAlign: 'right',
  },
})
const detailsSummary = css({
  cursor: 'pointer',
  fontSize: 'xs',
  color: 'muted.foreground',
  mt: '3',
  _hover: { color: 'foreground' },
})
const emptyText = css({ fontSize: 'sm', color: 'muted.foreground', py: '6', textAlign: 'center' })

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
  const detail =
    state === 'auth_required'
      ? integration.lastErrorCode === 'ConsentExpired'
        ? 'Le consentement Enedis a expiré. Renouvelez-le sur Conso API puis mettez à jour le jeton.'
        : 'Jeton refusé ou consentement retiré. Vérifiez le jeton et le PRM.'
      : state === 'broken'
        ? 'La configuration ou le format des données a changé. Les données affichées restent les dernières reçues.'
        : 'Conso API ne répond pas. Les dernières données restent affichées, une nouvelle tentative est prévue.'
  return (
    <Panel
      tone={state === 'degraded' ? 'warning' : 'negative'}
      title={integrationCopy(state).label}
      description={detail}
    >
      <styled.p fontSize="xs" color="muted.foreground">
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
        <styled.span fontSize="xs" color="muted.foreground" role="status">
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
        <styled.span fontSize="xs" color="negative">
          Demande impossible
        </styled.span>
      ) : null}
    </styled.div>
  )
}

function FreshnessStrip({ overview }: { overview: HomeEnergyOverview }) {
  const freshness = freshnessCopy(overview.freshness)
  const summary = buildHomeSummary(overview)
  return (
    <div className={strip} data-testid="home-freshness">
      <Status tone={freshness.tone} label={freshness.label} />
      <span>
        Dernier jour publié :{' '}
        <span className={stripValue}>
          {overview.freshness.latestDay ? formatDayLong(overview.freshness.latestDay) : 'aucun'}
        </span>
      </span>
      <span>
        Dernière synchro :{' '}
        <span className={stripValue}>{formatInstant(overview.integration.lastSuccessAt)}</span>
      </span>
      <span>Aujourd’hui : publié demain par Enedis</span>
      {summary.incompleteNotes.map(note => (
        <Status key={note} tone="attention" label={note} />
      ))}
    </div>
  )
}

function MonthlyTable({ overview }: { overview: HomeEnergyOverview }) {
  const rows = [...overview.months].reverse().slice(0, 24)
  return (
    <details>
      <summary className={detailsSummary}>Voir le tableau des mois</summary>
      <styled.div overflowX="auto" mt="2">
        <table className={table}>
          <caption className={css({ srOnly: true })}>Consommation et coût estimé par mois</caption>
          <thead>
            <tr>
              <th scope="col">Mois</th>
              <th scope="col">Total</th>
              <th scope="col">Jours</th>
              <th scope="col">Moyenne par jour</th>
              <th scope="col">vs mois précédent</th>
              <th scope="col">Coût estimé</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(month => (
              <tr key={month.month}>
                <th scope="row">{formatMonthLong(month.month)}</th>
                <td data-numeric="">{formatKwhCompact(month.energyWh)}</td>
                <td data-numeric="">
                  {month.daysMeasured}/{month.daysInMonth}
                </td>
                <td data-numeric="">{formatKwh(month.dailyAverageWh)}</td>
                <td data-numeric="">{formatChangeBp(month.momChangeBp)}</td>
                <td data-numeric="">{formatEuros(month.costMicroEur)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </styled.div>
    </details>
  )
}

function DailyTable({ overview }: { overview: HomeEnergyOverview }) {
  const rows = [...overview.days].reverse().slice(0, 31)
  const statusLabel = {
    measured: 'Mesuré',
    corrected: 'Corrigé',
    missing: 'Manquant',
    pending: 'Non publié',
  } as const
  return (
    <details>
      <summary className={detailsSummary}>Voir les 31 derniers jours</summary>
      <styled.div overflowX="auto" mt="2">
        <table className={table}>
          <caption className={css({ srOnly: true })}>
            Consommation quotidienne des 31 derniers jours
          </caption>
          <thead>
            <tr>
              <th scope="col">Jour</th>
              <th scope="col">Énergie</th>
              <th scope="col">État</th>
              <th scope="col">Coût estimé</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(day => (
              <tr key={day.day}>
                <th scope="row">{formatDayShort(day.day)}</th>
                <td data-numeric="">{formatKwh(day.energyWh)}</td>
                <td>{statusLabel[day.status]}</td>
                <td data-numeric="">{formatEuros(day.costMicroEur)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </styled.div>
    </details>
  )
}

function EnergyBody({
  overview,
  tariffs,
  isOwner,
}: {
  overview: HomeEnergyOverview
  tariffs: HomeTariffList | undefined
  isOwner: boolean
}) {
  const summary = buildHomeSummary(overview)
  const hasData = overview.freshness.latestDay !== null
  const notConfigured =
    overview.integration.state === 'not_configured' || overview.integration.state === 'disabled'

  return (
    <styled.div display="grid" gap="5">
      <IntegrationAlert overview={overview} />
      {notConfigured && !hasData ? (
        <NotConfiguredState
          title="Électricité non configurée"
          detail="Renseignez le jeton Conso API et le PRM dans l’environnement du worker. Aucune donnée fictive n’est affichée."
        />
      ) : null}
      {hasData || !notConfigured ? <FreshnessStrip overview={overview} /> : null}
      {hasData ? (
        <>
          <div className={kpiGrid}>
            <KpiTile
              label={summary.latestLabel}
              displayValue={summary.latestValue}
              {...(summary.latestHint ? { hint: summary.latestHint } : {})}
            />
            <KpiTile
              label="Moyenne 30 jours"
              displayValue={summary.averageValue}
              {...(summary.trendLabel ? { hint: summary.trendLabel } : {})}
            />
            <KpiTile
              label="Ce mois"
              displayValue={summary.monthValue}
              {...(summary.monthHint ? { hint: summary.monthHint } : {})}
            />
            <KpiTile
              label="Coût estimé du mois"
              displayValue={summary.costValue}
              hint={summary.costHint}
              tone={overview.cost.state === 'missing_tariff' ? 'warning' : 'plain'}
            />
          </div>
          <Panel title="Historique quotidien" description="12 derniers mois, un carré par jour">
            <EnergyHeatmap days={overview.days} />
            <DailyTable overview={overview} />
          </Panel>
          <div className={twoColumns}>
            <Panel title="Totaux mensuels" description="13 derniers mois">
              <MonthlyBars months={overview.months} />
              <MonthlyTable overview={overview} />
            </Panel>
            <Panel
              title="Courbe de charge"
              description={
                overview.intraday
                  ? formatDayLong(overview.intraday.day)
                  : 'Puissance moyenne par demi-heure'
              }
            >
              {overview.intraday ? (
                <IntradayCurve intraday={overview.intraday} />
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
        <Panel title="Historique quotidien">
          <p className={emptyText}>Aucune donnée reçue pour l’instant</p>
        </Panel>
      ) : null}
      <TariffPanel versions={tariffs?.versions ?? []} isOwner={isOwner} today={overview.today} />
    </styled.div>
  )
}

export function MaisonPage({ mode }: { mode: AuthMode | undefined }) {
  const options = mode ? { mode } : {}
  const overviewQuery = useQuery(homeOverviewQueryOptions(options))
  const tariffsQuery = useQuery(homeTariffsQueryOptions(options))
  const overview = overviewQuery.data
  const isOwner = mode === 'admin'
  const integration = overview ? integrationCopy(overview.integration.state) : null

  return (
    <styled.div display="grid" gap="5" data-domain="home">
      <PageHeader
        eyebrow="Électricité"
        title="Maison"
        status={
          <styled.div display="flex" gap="2" flexWrap="wrap" alignItems="center">
            {mode === 'demo' ? <DemoModeBadge /> : null}
            {mode ? <ProvenanceBadge provenance={mode === 'demo' ? 'demo' : 'private'} /> : null}
            {integration && mode === 'admin' ? (
              <Status tone={integration.tone} label={integration.label} />
            ) : null}
          </styled.div>
        }
        actions={isOwner && overview ? <RefreshAction overview={overview} /> : null}
      />
      {overviewQuery.isPending ? (
        <div className={kpiGrid} aria-busy="true">
          {['Hier', 'Moyenne 30 jours', 'Ce mois', 'Coût estimé du mois'].map(label => (
            <KpiTile key={label} label={label} loading />
          ))}
        </div>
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
