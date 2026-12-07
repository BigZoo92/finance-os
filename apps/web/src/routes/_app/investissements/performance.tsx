/**
 * Performance — the analytical dashboard of the decision system, honest first: the alpha
 * engine's state (no alpha until a pre-registered gate promotes a challenger), the
 * counterfactual portfolios with the months behind every figure, the market forecasts per model
 * and horizon (coverage, PIT, calibration), the household forecasts and their sequential test,
 * the research ledger, the shadow decisions, and how the decisions were followed. Both modes
 * read the API; demo is computed there on fictional data. `?forecast=<model>@<horizon>` picks
 * the forecast whose PIT and calibration are drawn.
 */
import { styled } from '@finance-os/styled-system/jsx'
import { Badge, Button, Status } from '@finance-os/ui/components'
import { AnalyticsPixelIcon } from '@finance-os/ui/icons/pixel'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import { z } from 'zod'
import { DecisionSubnav } from '@/components/investments/decision-subnav'
import {
  AlphaStatusBanner,
  CounterfactualPortfolios,
  MarketForecasts,
  ResearchLedger,
  ShadowDecisions,
} from '@/components/investments/performance-alpha'
import {
  Counterfactuals,
  DecisionAdherence,
  EdgeStatus,
  ForecastFamily,
  PerformanceNotes,
} from '@/components/investments/performance-view'
import { PageHeader } from '@/components/surfaces/page-header'
import { UnavailableState } from '@/components/surfaces/unavailable-state'
import { loadAuthMode, useAuthMode } from '@/features/intelligence/auth-mode'
import { performanceQueryOptions } from '@/features/intelligence/query-options'
import { prefetchPanelQuery } from '@/features/route-prefetch'

// An unreadable selection falls back to the first resolved forecast.
const searchSchema = z.object({
  forecast: z.string().max(160).optional().catch(undefined),
})

export const Route = createFileRoute('/_app/investissements/performance')({
  staticData: { domain: 'finance' },
  validateSearch: search => searchSchema.parse(search),
  loader: async ({ context }) => {
    const mode = await loadAuthMode(context.queryClient)
    if (!mode) return
    await prefetchPanelQuery(context.queryClient, performanceQueryOptions({ mode }))
  },
  component: PerformancePage,
})

function PerformancePage() {
  const { forecast } = Route.useSearch()
  const authMode = useAuthMode()
  const performanceQuery = useQuery(performanceQueryOptions({ mode: authMode }))
  const performance = performanceQuery.data
  const retry = () => void performanceQuery.refetch()

  return (
    <styled.div spaceY="10">
      <styled.div spaceY="6">
        <PageHeader
          eyebrow="Investissements"
          icon={<AnalyticsPixelIcon size={12} />}
          title="Performance"
          {...(authMode === 'demo'
            ? {
                description: 'Démo : prévisions et décisions fictives, calculées par le moteur.',
                status: <Badge variant="warning">Démo</Badge>,
              }
            : {})}
          actions={
            <Button asChild variant="ghost" minH="11" sm={{ minH: '9' }}>
              <Link to="/ia/laboratoire">Laboratoire de recherche</Link>
            </Button>
          }
        />
        <DecisionSubnav current="performance" />
      </styled.div>

      {performance === undefined ? (
        performanceQuery.isError ? (
          <UnavailableState label="Performance indisponible" onRetry={retry} />
        ) : (
          <Status tone="progress" label="Chargement de la performance" />
        )
      ) : (
        <>
          {performanceQuery.isError ? (
            <UnavailableState
              label="Actualisation impossible, performance précédente affichée"
              onRetry={retry}
            />
          ) : null}
          <AlphaStatusBanner evidence={performance.evidence} />
          <CounterfactualPortfolios portfolio={performance.portfolio} />
          <MarketForecasts marketForecasts={performance.marketForecasts} selected={forecast} />
          <EdgeStatus performance={performance} />
          {performance.forecasting.map(family => (
            <ForecastFamily key={family.family} family={family} />
          ))}
          <ResearchLedger research={performance.research} />
          <ShadowDecisions shadow={performance.shadow} />
          <DecisionAdherence decisions={performance.decisions} />
          <Counterfactuals counterfactuals={performance.counterfactuals} />
          <PerformanceNotes notes={performance.notes} />
        </>
      )}
    </styled.div>
  )
}
