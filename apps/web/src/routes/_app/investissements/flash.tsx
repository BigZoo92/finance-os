/**
 * Flash — the rare out-of-cycle alerts with their full lifecycle: emitted, held back by the
 * attention policy (and why), seen, acted on or ignored, each linked to the decision episode
 * that raised it, with the monthly attention budget they draw on.
 */
import { styled } from '@finance-os/styled-system/jsx'
import { Badge, Status } from '@finance-os/ui/components'
import { BellPixelIcon } from '@finance-os/ui/icons/pixel'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { DecisionSubnav } from '@/components/investments/decision-subnav'
import { FlashBudget, FlashItems } from '@/components/investments/flash-list'
import { PageHeader } from '@/components/surfaces/page-header'
import { UnavailableState } from '@/components/surfaces/unavailable-state'
import { loadAuthMode, useAuthMode } from '@/features/intelligence/auth-mode'
import { flashListQueryOptions } from '@/features/intelligence/query-options'
import { prefetchPanelQuery } from '@/features/route-prefetch'

export const Route = createFileRoute('/_app/investissements/flash')({
  staticData: { domain: 'finance' },
  loader: async ({ context }) => {
    const mode = await loadAuthMode(context.queryClient)
    if (!mode) return
    await prefetchPanelQuery(context.queryClient, flashListQueryOptions({ mode }))
  },
  component: FlashPage,
})

function FlashPage() {
  const authMode = useAuthMode()
  const flashQuery = useQuery(flashListQueryOptions({ mode: authMode }))
  const flash = flashQuery.data
  const retry = () => void flashQuery.refetch()

  return (
    <styled.div spaceY="10">
      <styled.div spaceY="6">
        <PageHeader
          eyebrow="Investissements"
          icon={<BellPixelIcon size={12} />}
          title="Flash"
          {...(authMode === 'demo'
            ? {
                description: 'Démo : alertes fictives, calculées par le moteur.',
                status: <Badge variant="warning">Démo</Badge>,
              }
            : {})}
        />
        <DecisionSubnav current="flash" />
      </styled.div>

      {flash === undefined ? (
        flashQuery.isError ? (
          <UnavailableState label="Alertes Flash indisponibles" onRetry={retry} />
        ) : (
          <Status tone="progress" label="Chargement des alertes" />
        )
      ) : (
        <>
          {flashQuery.isError ? (
            <UnavailableState
              label="Actualisation impossible, alertes précédentes affichées"
              onRetry={retry}
            />
          ) : null}
          <FlashBudget
            used={flash.budgetUsedThisMonth}
            monthly={flash.budgetMonthly}
            exempt={flash.budgetExemptClasses}
          />
          <FlashItems items={flash.items} />
        </>
      )}
    </styled.div>
  )
}
