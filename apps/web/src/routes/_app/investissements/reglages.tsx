/**
 * Réglages de décision — what the decision engine needs from the owner: the household profile
 * (essential spending sets the safety buffer), the investment policy it applies (the default one
 * until approved) and the class of each held instrument (no allocation while material value is
 * unclassified). Every declaration is a new version that applies from the next decision cycle.
 * Demo reads the deterministic settings computed by the API and stays read-only.
 */
import { styled } from '@finance-os/styled-system/jsx'
import { Badge } from '@finance-os/ui/components'
import { CogPixelIcon } from '@finance-os/ui/icons/pixel'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'
import { DecisionSubnav } from '@/components/investments/decision-subnav'
import { HeldInstrumentsPanel } from '@/components/investments/held-instruments-panel'
import { HouseholdProfilePanel } from '@/components/investments/household-profile-panel'
import { InvestmentPolicyPanel } from '@/components/investments/investment-policy-panel'
import { NextCycleNotice } from '@/components/investments/settings-shared'
import { PageHeader } from '@/components/surfaces/page-header'
import { authMeQueryOptions } from '@/features/auth-query-options'
import type { AuthMode } from '@/features/auth-types'
import { resolveAuthViewState } from '@/features/auth-view-state'
import { postDecisionCycle } from '@/features/intelligence/api'
import { cycleResultView } from '@/features/intelligence/labels'
import {
  decisionSettingsQueryOptions,
  heldInstrumentsQueryOptions,
  intelligenceQueryKeys,
} from '@/features/intelligence/query-options'
import { prefetchPanelQuery } from '@/features/route-prefetch'
import { toErrorMessage } from '@/lib/format'

export const Route = createFileRoute('/_app/investissements/reglages')({
  staticData: { domain: 'finance' },
  loader: async ({ context }) => {
    const auth = await context.queryClient.fetchQuery(authMeQueryOptions())
    const mode: AuthMode | undefined =
      auth.mode === 'admin' ? 'admin' : auth.mode === 'demo' ? 'demo' : undefined
    if (!mode) return
    // Each panel fails alone: an unavailable read shows its own state with a retry.
    await Promise.all([
      prefetchPanelQuery(context.queryClient, decisionSettingsQueryOptions({ mode })),
      prefetchPanelQuery(context.queryClient, heldInstrumentsQueryOptions({ mode })),
    ])
  },
  component: DecisionSettingsPage,
})

type SettingsSection = 'household' | 'policy' | 'instruments'

function DecisionSettingsPage() {
  const queryClient = useQueryClient()
  const authQuery = useQuery(authMeQueryOptions())
  const authViewState = resolveAuthViewState({
    isPending: authQuery.isPending,
    ...(authQuery.data?.mode ? { mode: authQuery.data.mode } : {}),
  })
  const authMode: AuthMode | undefined =
    authViewState === 'admin' ? 'admin' : authViewState === 'demo' ? 'demo' : undefined
  const isAdmin = authMode === 'admin'

  const settingsQuery = useQuery(decisionSettingsQueryOptions({ mode: authMode }))
  const instrumentsQuery = useQuery(heldInstrumentsQueryOptions({ mode: authMode }))

  // Admin only: the controls are never rendered in demo, where the API refuses every write.
  const canEditSettings = isAdmin && settingsQuery.data?.mode === 'admin'
  const canEditInstruments = isAdmin && instrumentsQuery.data?.mode === 'admin'

  const [saved, setSaved] = useState<{ section: SettingsSection; label: string } | null>(null)
  const cycleMutation = useMutation({
    mutationFn: postDecisionCycle,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: intelligenceQueryKeys.all }),
  })

  const onSaved = (section: SettingsSection) => (label: string) => {
    cycleMutation.reset()
    setSaved({ section, label })
  }

  const noticeFor = (section: SettingsSection) =>
    saved?.section === section ? (
      <NextCycleNotice
        state={{
          savedLabel: saved.label,
          onRunCycle: () => cycleMutation.mutate(),
          isPending: cycleMutation.isPending,
          result: cycleMutation.data ? cycleResultView(cycleMutation.data) : null,
          errorMessage: cycleMutation.isError ? toErrorMessage(cycleMutation.error) : null,
        }}
      />
    ) : null

  const retrySettings = () => void settingsQuery.refetch()

  return (
    <styled.div spaceY="12">
      <styled.div spaceY="6">
        <PageHeader
          eyebrow="Investissements"
          icon={<CogPixelIcon size={12} />}
          title="Réglages de décision"
          {...(authMode === 'demo'
            ? {
                description:
                  'Démo en lecture seule : déclarer le foyer, valider une politique et classer un instrument sont réservés au mode admin.',
                status: <Badge variant="warning">Démo</Badge>,
              }
            : {})}
        />
        <DecisionSubnav current="settings" />
      </styled.div>

      <HouseholdProfilePanel
        settings={settingsQuery.data}
        isError={settingsQuery.isError}
        onRetry={retrySettings}
        canEdit={canEditSettings}
        onSaved={onSaved('household')}
        notice={noticeFor('household')}
      />

      <InvestmentPolicyPanel
        settings={settingsQuery.data}
        isError={settingsQuery.isError}
        onRetry={retrySettings}
        canEdit={canEditSettings}
        onSaved={onSaved('policy')}
        notice={noticeFor('policy')}
      />

      <HeldInstrumentsPanel
        list={instrumentsQuery.data}
        isError={instrumentsQuery.isError}
        onRetry={() => void instrumentsQuery.refetch()}
        canEdit={canEditInstruments}
        onSaved={onSaved('instruments')}
        notice={noticeFor('instruments')}
      />
    </styled.div>
  )
}
