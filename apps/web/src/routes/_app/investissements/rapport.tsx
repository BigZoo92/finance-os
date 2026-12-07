/**
 * Rapport mensuel — the month's decision in short, the alpha engine's lines (status,
 * calibration, signal contribution), next month's plan, then how the previous month was followed.
 * The month is a search param (`?month=YYYY-MM`); without it the API reports its current month.
 * A month without a decision episode says so instead of showing empty figures.
 */
import { styled } from '@finance-os/styled-system/jsx'
import { Badge, Status } from '@finance-os/ui/components'
import { NewspaperPixelIcon } from '@finance-os/ui/icons/pixel'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { DecisionSubnav } from '@/components/investments/decision-subnav'
import {
  MonthlyReportBody,
  MonthPicker,
  PreviousMonthFollowThrough,
  ReportAlphaLines,
  ReportNextMonth,
  ReportNotes,
} from '@/components/investments/monthly-report-view'
import { PersonalEmptyState } from '@/components/personal/personal-ux'
import { PageHeader } from '@/components/surfaces/page-header'
import { UnavailableState } from '@/components/surfaces/unavailable-state'
import { loadAuthMode, useAuthMode } from '@/features/intelligence/auth-mode'
import { formatMonth, MONTH_PATTERN } from '@/features/intelligence/labels'
import { monthlyReportQueryOptions } from '@/features/intelligence/query-options'
import { prefetchPanelQuery } from '@/features/route-prefetch'

// An unreadable month falls back to the current one rather than failing the page.
const searchSchema = z.object({
  month: z.string().regex(MONTH_PATTERN).optional().catch(undefined),
})

export const Route = createFileRoute('/_app/investissements/rapport')({
  staticData: { domain: 'finance' },
  validateSearch: search => searchSchema.parse(search),
  loaderDeps: ({ search }) => ({ month: search.month }),
  loader: async ({ context, deps }) => {
    const mode = await loadAuthMode(context.queryClient)
    if (!mode) return
    await prefetchPanelQuery(
      context.queryClient,
      monthlyReportQueryOptions({ mode, month: deps.month })
    )
  },
  component: MonthlyReportPage,
})

function MonthlyReportPage() {
  const { month } = Route.useSearch()
  const authMode = useAuthMode()
  const reportQuery = useQuery(monthlyReportQueryOptions({ mode: authMode, month }))
  const report = reportQuery.data
  const retry = () => void reportQuery.refetch()
  const shownMonth = report?.month ?? month

  return (
    <styled.div spaceY="10">
      <styled.div spaceY="6">
        <PageHeader
          eyebrow="Investissements"
          icon={<NewspaperPixelIcon size={12} />}
          title="Rapport mensuel"
          {...(authMode === 'demo'
            ? {
                description: 'Démo : décisions fictives, calculées par le moteur.',
                status: <Badge variant="warning">Démo</Badge>,
              }
            : {})}
        />
        <DecisionSubnav current="report" />
      </styled.div>

      <MonthPicker month={shownMonth} explicit={month !== undefined} />

      {report === undefined ? (
        reportQuery.isError ? (
          <UnavailableState label="Rapport indisponible" onRetry={retry} />
        ) : (
          <Status tone="progress" label="Chargement du rapport" />
        )
      ) : (
        <>
          {reportQuery.isError ? (
            <UnavailableState
              label="Actualisation impossible, rapport précédent affiché"
              onRetry={retry}
            />
          ) : null}
          {report.status === 'no_episode' ? (
            <PersonalEmptyState
              title="Aucune décision ce mois-ci"
              description={`Aucun cycle de décision n’a été enregistré en ${formatMonth(report.month).toLowerCase()}.`}
            />
          ) : (
            <MonthlyReportBody report={report} />
          )}
          <ReportAlphaLines report={report} />
          <ReportNextMonth next={report.nextMonth} />
          <PreviousMonthFollowThrough previous={report.previousMonth} />
          <ReportNotes notes={report.notes} />
        </>
      )}
    </styled.div>
  )
}
