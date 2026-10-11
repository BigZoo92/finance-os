/**
 * Performance — an honest view of the decision system: whether any forecasting skill is
 * demonstrated (none until the pre-registered test rejects), each forecast family with both
 * models and the test, the counterfactuals of past decisions, and how the decisions were
 * followed. Both modes read the API; demo is computed there on fictional data.
 */
import { styled } from '@finance-os/styled-system/jsx'
import { Badge, Button, Status } from '@finance-os/ui/components'
import { AnalyticsPixelIcon } from '@finance-os/ui/icons/pixel'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import { DecisionSubnav } from '@/components/investments/decision-subnav'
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

export const Route = createFileRoute('/_app/investissements/performance')({
  loader: async ({ context }) => {
    const mode = await loadAuthMode(context.queryClient)
    if (!mode) return
    await prefetchPanelQuery(context.queryClient, performanceQueryOptions({ mode }))
  },
  component: PerformancePage,
})

function PerformancePage() {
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
          <EdgeStatus performance={performance} />
          {performance.forecasting.map(family => (
            <ForecastFamily key={family.family} family={family} />
          ))}
          <Counterfactuals counterfactuals={performance.counterfactuals} />
          <DecisionAdherence decisions={performance.decisions} />
          <PerformanceNotes notes={performance.notes} />
        </>
      )}
    </styled.div>
  )
}
