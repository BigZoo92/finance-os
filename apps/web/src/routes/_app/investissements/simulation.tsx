/**
 * Simulation — simulated execution of recommendations, never a real order. The banner says so on
 * every state of the page. Admin arms or trips the kill switch with a reason, proposes an order
 * from a recommendation, approves it against its own canonical hash and runs the simulator.
 * Demo reads the API's empty state and stays read-only.
 */
import { styled } from '@finance-os/styled-system/jsx'
import { Badge, Status } from '@finance-os/ui/components'
import { PlayPixelIcon } from '@finance-os/ui/icons/pixel'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { DecisionSubnav } from '@/components/investments/decision-subnav'
import { IntentList, ProposeIntentPanel } from '@/components/simulation/simulation-intents'
import {
  KillSwitchPanel,
  ShadowPortfolio,
  SimulationLimits,
  SimulationOnlyBanner,
} from '@/components/simulation/simulation-panels'
import { PageHeader } from '@/components/surfaces/page-header'
import { UnavailableState } from '@/components/surfaces/unavailable-state'
import { loadAuthMode, useAuthMode } from '@/features/intelligence/auth-mode'
import { decisionViewQueryOptions } from '@/features/intelligence/query-options'
import { prefetchPanelQuery } from '@/features/route-prefetch'
import { simulationStateQueryOptions } from '@/features/simulation/query-options'
import { decisionNames, simulableRecommendations } from '@/features/simulation/simulation'

export const Route = createFileRoute('/_app/investissements/simulation')({
  staticData: { domain: 'finance' },
  loader: async ({ context }) => {
    const mode = await loadAuthMode(context.queryClient)
    if (!mode) return
    await Promise.all([
      prefetchPanelQuery(context.queryClient, simulationStateQueryOptions({ mode })),
      // The current decision names the instruments and offers the recommendations to simulate.
      mode === 'admin'
        ? prefetchPanelQuery(context.queryClient, decisionViewQueryOptions({ mode }))
        : null,
    ])
  },
  component: SimulationPage,
})

function SimulationPage() {
  const authMode = useAuthMode()
  const isAdmin = authMode === 'admin'
  const stateQuery = useQuery(simulationStateQueryOptions({ mode: authMode }))
  const decisionQuery = useQuery(decisionViewQueryOptions({ mode: isAdmin ? 'admin' : undefined }))
  const state = stateQuery.data
  const names = decisionNames(decisionQuery.data)
  const retry = () => void stateQuery.refetch()

  return (
    <styled.div spaceY="10">
      <styled.div spaceY="6">
        <PageHeader
          eyebrow="Investissements"
          icon={<PlayPixelIcon size={12} />}
          title="Simulation"
          {...(authMode === 'demo'
            ? {
                description:
                  'Démo en lecture seule : armer le coupe-circuit, proposer, approuver et exécuter un ordre simulé sont réservés au mode admin.',
                status: <Badge variant="warning">Démo</Badge>,
              }
            : {})}
        />
        <DecisionSubnav current="simulation" />
        <SimulationOnlyBanner />
      </styled.div>

      {state === undefined ? (
        stateQuery.isError ? (
          <UnavailableState label="Simulation indisponible" onRetry={retry} />
        ) : (
          <Status tone="progress" label="Chargement de la simulation" />
        )
      ) : (
        <>
          {stateQuery.isError ? (
            <UnavailableState
              label="Actualisation impossible, état précédent affiché"
              onRetry={retry}
            />
          ) : null}
          <styled.div
            display="grid"
            gap="10"
            lg={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}
          >
            <KillSwitchPanel
              state={state.killSwitch}
              reason={state.killSwitchReason}
              canEdit={isAdmin}
            />
            <SimulationLimits limits={state.limits} />
          </styled.div>
          {isAdmin ? (
            <ProposeIntentPanel
              recommendations={simulableRecommendations(decisionQuery.data)}
              instrumentNames={names.instruments}
            />
          ) : null}
          <IntentList
            intents={state.intents}
            canAct={isAdmin}
            approvalTtlMinutes={state.limits.approvalTtlMinutes}
            instrumentNames={names.instruments}
            accountNames={names.accounts}
          />
          <ShadowPortfolio positions={state.shadowPositions} instrumentNames={names.instruments} />
        </>
      )}
    </styled.div>
  )
}
