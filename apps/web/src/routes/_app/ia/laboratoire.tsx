/**
 * Laboratoire — the research lab of the decision system: falsifiable hypotheses scored as
 * probabilities (with their calibration), versioned theses, and the log of opportunities seen
 * and discarded. It is isolated from decisions, and says so first. Research belongs with the
 * other expert research route (`/ia/trading-lab`): reached from the command palette and from the
 * Investments performance page, not from the primary navigation. Demo reads the API's fictional
 * lab and stays read-only.
 */
import { styled } from '@finance-os/styled-system/jsx'
import { Badge, Button, Status } from '@finance-os/ui/components'
import { FlaskIcon } from '@phosphor-icons/react/dist/csr/Flask'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import {
  CalibrationSummary,
  HypothesisList,
  LabIsolation,
  OpportunityLog,
  ThesisList,
} from '@/components/lab/lab-sections'
import { PageHeader } from '@/components/surfaces/page-header'
import { UnavailableState } from '@/components/surfaces/unavailable-state'
import { loadAuthMode, useAuthMode } from '@/features/intelligence/auth-mode'
import { labQueryOptions } from '@/features/intelligence/query-options'
import { prefetchPanelQuery } from '@/features/route-prefetch'
import { useUtcToday } from '@/lib/use-utc-today'

export const Route = createFileRoute('/_app/ia/laboratoire')({
  staticData: { domain: 'finance' },
  loader: async ({ context }) => {
    const mode = await loadAuthMode(context.queryClient)
    if (!mode) return
    await prefetchPanelQuery(context.queryClient, labQueryOptions({ mode }))
  },
  component: LabPage,
})

function LabPage() {
  const authMode = useAuthMode()
  const labQuery = useQuery(labQueryOptions({ mode: authMode }))
  const today = useUtcToday()
  const lab = labQuery.data
  // Admin only: the forms are never rendered in demo, where the API refuses every write.
  const canEdit = authMode === 'admin' && lab?.mode === 'admin'
  const retry = () => void labQuery.refetch()

  return (
    <styled.div spaceY="10">
      <styled.div spaceY="6">
        <PageHeader
          eyebrow="Recherche"
          icon={<FlaskIcon size={12} />}
          title="Laboratoire"
          {...(authMode === 'demo'
            ? {
                description:
                  'Démo en lecture seule : enregistrer, résoudre une hypothèse et ajouter une thèse sont réservés au mode admin.',
                status: <Badge variant="warning">Démo</Badge>,
              }
            : {})}
          actions={
            <Button asChild variant="ghost" minH="11" sm={{ minH: '9' }}>
              <Link to="/investissements/performance">Performance des décisions</Link>
            </Button>
          }
        />
        <LabIsolation statement={lab?.isolation} />
      </styled.div>

      {lab === undefined ? (
        labQuery.isError ? (
          <UnavailableState label="Laboratoire indisponible" onRetry={retry} />
        ) : (
          <Status tone="progress" label="Chargement du laboratoire" />
        )
      ) : (
        <>
          {labQuery.isError ? (
            <UnavailableState
              label="Actualisation impossible, laboratoire précédent affiché"
              onRetry={retry}
            />
          ) : null}
          <CalibrationSummary calibration={lab.calibration} />
          <HypothesisList hypotheses={lab.hypotheses} canEdit={canEdit} today={today} />
          <ThesisList theses={lab.theses} canEdit={canEdit} />
          <OpportunityLog opportunities={lab.opportunities} />
        </>
      )}
    </styled.div>
  )
}
