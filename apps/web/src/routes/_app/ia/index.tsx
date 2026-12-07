import type { InvestmentsDecisionView } from '@finance-os/api-contract/intelligence'
import { css, cva } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { Badge, Button, CurrencyAmount, Status } from '@finance-os/ui/components'
import {
  ChevronDownPixelIcon,
  CogPixelIcon,
  NotebookPixelIcon,
  RefreshPixelIcon,
  RobotPixelIcon,
} from '@finance-os/ui/icons/pixel'
import { type UseQueryResult, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import { useState } from 'react'
import { AdvisorProfileDrawer } from '@/components/advisor/advisor-profile-drawer'
import { PageHeader } from '@/components/surfaces/page-header'
import { UnavailableState } from '@/components/surfaces/unavailable-state'
import {
  isSupersededByDecisionSystem,
  SUPERSEDED_HISTORY_LABEL,
} from '@/features/advisor-superseded'
import { getAiAdvisorUiFlags } from '@/features/ai-advisor-config'
import { authMeQueryOptions } from '@/features/auth-query-options'
import type { AuthMode } from '@/features/auth-types'
import { resolveAuthViewState } from '@/features/auth-view-state'
import {
  postDashboardInvestmentPlanGenerate,
  putDashboardInvestmentStrategy,
} from '@/features/dashboard-api'
import {
  dashboardAdvisorJournalQueryOptionsWithMode,
  dashboardInvestmentPlanLatestQueryOptionsWithMode,
  dashboardInvestmentStrategyQueryOptionsWithMode,
  dashboardQueryKeys,
} from '@/features/dashboard-query-options'
import type { DashboardAdvisorDecisionKind } from '@/features/dashboard-types'
import {
  openActionRecommendations,
  openActionsLabel,
} from '@/features/intelligence/decision-summary'
import { VERDICT_VIEW } from '@/features/intelligence/labels'
import { decisionViewQueryOptions } from '@/features/intelligence/query-options'
import { type AdvisorPlanRow, advisorPlanRows } from '@/features/investment-strategy-view-model'
import { prefetchPanelQuery } from '@/features/route-prefetch'
import { formatDateTime } from '@/lib/format'
import { pushToast } from '@/lib/toast-store'

export const Route = createFileRoute('/_app/ia/')({
  loader: async ({ context }) => {
    const auth = await context.queryClient.fetchQuery(authMeQueryOptions())
    const mode: AuthMode | undefined =
      auth.mode === 'admin' ? 'admin' : auth.mode === 'demo' ? 'demo' : undefined
    if (!mode) return

    const flags = getAiAdvisorUiFlags()
    const visible = flags.enabled && (!flags.adminOnly || mode === 'admin')
    if (!visible) return

    // The page shows its own unavailable state; a failure never reaches the SSR payload. The
    // current decision leads; the legacy plan is read only as history (or, API rollback switch
    // on, as the legacy channel).
    await Promise.all([
      prefetchPanelQuery(context.queryClient, decisionViewQueryOptions({ mode })),
      prefetchPanelQuery(
        context.queryClient,
        dashboardInvestmentPlanLatestQueryOptionsWithMode({ mode })
      ),
    ])
  },
  component: AdvisorPage,
})

const DECISION_LABEL: Record<DashboardAdvisorDecisionKind, string> = {
  accepted: 'Suivie',
  rejected: 'Écartée',
  deferred: 'Reportée',
  ignored: 'Sans suite',
}

const formatPercent = (value: number | null) =>
  value === null
    ? 'Indisponible'
    : `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(value)} %`

const eyebrow = css({
  fontFamily: 'mono',
  fontSize: '10px',
  textTransform: 'uppercase',
  letterSpacing: '0.19em',
  color: 'muted.foreground',
})

const mutedText = css({ textStyle: 'sm', color: 'muted.foreground' })

const mutedIcon = css({ color: 'muted.foreground' })

const decisionLink = css({
  display: 'inline-flex',
  minH: '11',
  alignItems: 'center',
  rounded: 'control',
  textStyle: 'sm',
  color: 'primary',
  textUnderlineOffset: '4px',
  outlineStyle: 'none',
  _hover: { textDecorationLine: 'underline' },
  _focusVisible: { boxShadow: '0 0 0 2px color-mix(in srgb, {colors.ring} 70%, transparent)' },
  sm: { minH: '0' },
})

const historySummary = css({
  display: 'flex',
  minH: '11',
  cursor: 'pointer',
  listStyleType: 'none',
  alignItems: 'center',
  gap: '3',
  rounded: 'control',
  textStyle: 'sm',
  fontWeight: 'medium',
  outlineStyle: 'none',
  _focusVisible: { boxShadow: '0 0 0 2px color-mix(in srgb, {colors.ring} 70%, transparent)' },
  '&::-webkit-details-marker': { display: 'none' },
})

// The chevron follows the open state of its `<details>` group.
const historyChevron = css({
  color: 'muted.foreground',
  transitionProperty: 'transform, translate, scale, rotate',
  transitionDuration: 'fast',
  transitionTimingFunction: 'outQuart',
  '[data-group=disclosure][open] &': { rotate: '180deg' },
  _motionReduce: { transitionProperty: 'none' },
})

const journalEntry = css({
  display: 'flex',
  flexDirection: 'column',
  gap: '1',
  borderLeftWidth: '1px',
  borderColor: 'border/70',
  py: '1',
  pl: '3',
  sm: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: '4' },
})

const actionRow = css({
  borderBottomWidth: '1px',
  borderColor: 'border/70',
  _last: { borderBottomWidth: '0' },
})

const actionRowButton = css({
  display: 'grid',
  minH: '74px',
  w: 'full',
  gridTemplateColumns: '88px minmax(0, 1fr) auto',
  alignItems: 'center',
  columnGap: '3',
  py: '3',
  textAlign: 'left',
  outlineStyle: 'none',
  transitionProperty: 'colors',
  transitionDuration: 'fast',
  transitionTimingFunction: 'outQuart',
  _hover: { bg: 'accent/25' },
  _focusVisible: {
    boxShadow: 'inset 0 0 0 2px color-mix(in srgb, {colors.ring} 70%, transparent)',
  },
  sm: { gridTemplateColumns: '105px minmax(0, 1.2fr) minmax(120px, 0.7fr) auto', columnGap: '5' },
})

const actionMeta = css({
  mt: '1',
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: '2',
  fontFamily: 'mono',
  fontSize: '10px',
  color: 'muted.foreground',
})

const bucketTone = cva({
  base: {},
  variants: {
    bucket: {
      core: { color: 'foreground' },
      growth: { color: 'ai' },
      asymmetric: { color: 'warning' },
    },
  },
})

const rowChevron = cva({
  base: {
    color: 'muted.foreground',
    transitionProperty: 'transform, translate, scale, rotate',
    transitionDuration: 'fast',
    transitionTimingFunction: 'outQuart',
    _motionReduce: { transitionProperty: 'none' },
  },
  variants: {
    expanded: {
      true: { rotate: '180deg' },
      false: {},
    },
  },
})

const actionDetail = css({
  display: 'grid',
  gap: '4',
  bg: 'surface.1/45',
  px: '3',
  py: '4',
  textStyle: 'xs',
  sm: { gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', px: '4' },
})

const detailLabel = css({
  fontFamily: 'mono',
  fontSize: '9px',
  textTransform: 'uppercase',
  letterSpacing: '0.16em',
  color: 'muted.foreground',
})

// Tailwind's `divide-y` drew the rule under every row but the last.
const loadingRows = css({
  display: 'block',
  '& > :not(:last-child)': { borderBottomWidth: '1px', borderColor: 'border/70' },
})

const skeleton = cva({
  base: {
    animation: 'pulse 2s cubic-bezier(0.4, 0, 0.6, 1) infinite',
    bg: 'muted',
    _motionReduce: { animation: 'none' },
  },
  variants: {
    shape: {
      control: { rounded: 'control' },
      pill: { rounded: 'full' },
      flat: {},
    },
  },
  defaultVariants: { shape: 'control' },
})

const Skeleton = styled('span', skeleton)
const SkeletonBlock = styled('div', skeleton)

function AdvisorPage() {
  const queryClient = useQueryClient()
  const [profileOpen, setProfileOpen] = useState(false)
  const [expandedRow, setExpandedRow] = useState<string | null>(null)
  const authQuery = useQuery(authMeQueryOptions())
  const authViewState = resolveAuthViewState({
    isPending: authQuery.isPending,
    ...(authQuery.data?.mode ? { mode: authQuery.data.mode } : {}),
  })
  const isAdmin = authViewState === 'admin'
  const isDemo = authViewState === 'demo'
  const mode: AuthMode | undefined = isAdmin ? 'admin' : isDemo ? 'demo' : undefined
  const flags = getAiAdvisorUiFlags()
  const advisorVisible = flags.enabled && (!flags.adminOnly || isAdmin)
  const modeOptions = advisorVisible && mode ? { mode } : {}

  // Current recommendations: the stored decision episode, the same read as /investissements.
  const decisionQuery = useQuery(
    decisionViewQueryOptions({ mode: advisorVisible ? mode : undefined })
  )
  const planQuery = useQuery(dashboardInvestmentPlanLatestQueryOptionsWithMode(modeOptions))
  // The legacy controls (profile, plan refresh) exist only while the API still serves the legacy
  // plan as live, its rollback switch on. A pending or failed read counts as retired.
  const legacyLive = planQuery.data !== undefined && planQuery.data.superseded !== true
  const strategyQuery = useQuery({
    ...dashboardInvestmentStrategyQueryOptionsWithMode(modeOptions),
    enabled: legacyLive && mode !== undefined,
  })
  const journalQuery = useQuery(
    dashboardAdvisorJournalQueryOptionsWithMode({
      ...modeOptions,
      limit: 4,
    })
  )

  const generatePlanMutation = useMutation({
    mutationFn: () => postDashboardInvestmentPlanGenerate(false),
    onSuccess: async response => {
      queryClient.setQueryData(dashboardQueryKeys.investmentPlanLatest('admin'), response)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: dashboardQueryKeys.investmentPlanLatest() }),
        queryClient.invalidateQueries({ queryKey: dashboardQueryKeys.investmentStatus() }),
        queryClient.invalidateQueries({ queryKey: dashboardQueryKeys.investmentHypotheses() }),
        queryClient.invalidateQueries({ queryKey: dashboardQueryKeys.investmentScorecard() }),
        queryClient.invalidateQueries({ queryKey: dashboardQueryKeys.investmentLessons() }),
      ])
      pushToast({
        title: 'Plan actualisé',
        description: 'Le nouveau plan reste une recommandation à valider.',
        tone: 'success',
      })
    },
    onError: async error => {
      // The API retired the plan meanwhile: the notice says where recommendations are read, and
      // the plan is read again so it turns into history.
      if (isSupersededByDecisionSystem(error)) {
        await queryClient.invalidateQueries({
          queryKey: dashboardQueryKeys.investmentPlanLatest(),
        })
        return
      }
      pushToast({
        title: 'Actualisation impossible',
        description: 'Le plan actuel reste affiché sans modification.',
        tone: 'error',
      })
    },
  })
  const planSuperseded = isSupersededByDecisionSystem(generatePlanMutation.error)

  const updateProfileMutation = useMutation({
    mutationFn: putDashboardInvestmentStrategy,
    onSuccess: async response => {
      queryClient.setQueryData(dashboardQueryKeys.investmentStrategy('admin'), response)
      await queryClient.invalidateQueries({
        queryKey: dashboardQueryKeys.investmentPlanLatest(),
      })
      setProfileOpen(false)
      pushToast({
        title: 'Profil enregistré',
        description: 'Le plan actuel n’a pas été recalculé. Actualisez-le quand vous êtes prêt.',
        tone: 'success',
      })
    },
    onError: () => {
      pushToast({
        title: 'Enregistrement impossible',
        description: 'Le profil précédent est conservé.',
        tone: 'error',
      })
    },
  })

  if (authViewState === 'pending') {
    return <AdvisorLoading />
  }

  if (!advisorVisible) {
    return (
      <styled.div spaceY="8">
        <PageHeader icon={<RobotPixelIcon size={13} />} eyebrow="IA" title="Advisor" />
        <styled.section
          borderYWidth="1px"
          borderColor="border/60"
          py="10"
          aria-labelledby="advisor-unavailable"
        >
          <styled.h2 id="advisor-unavailable" textStyle="md" fontWeight="medium">
            Advisor indisponible sur cette session
          </styled.h2>
          <styled.p mt="2" maxW="xl" textStyle="sm" lineHeight="relaxed" color="muted.foreground">
            {flags.enabled
              ? 'Cette expérience est réservée à la session administrateur.'
              : 'Cette expérience est désactivée par la configuration actuelle.'}
          </styled.p>
        </styled.section>
      </styled.div>
    )
  }

  const plan = planQuery.data?.plan ?? null
  const rows = advisorPlanRows(plan)
  const canRefreshPlan = isAdmin && legacyLive && !planSuperseded

  return (
    <styled.div spaceY="7">
      <PageHeader
        icon={<RobotPixelIcon size={13} />}
        eyebrow="IA"
        title="Advisor"
        {...(isDemo ? { status: <Badge variant="warning">Démo déterministe</Badge> } : {})}
        {...(legacyLive
          ? {
              actions: (
                <Button
                  type="button"
                  variant="outline"
                  minH="11"
                  w="full"
                  sm={{ minH: '9', w: 'auto' }}
                  onClick={() => setProfileOpen(true)}
                >
                  <CogPixelIcon size={14} aria-hidden="true" />
                  Profil
                </Button>
              ),
            }
          : {})}
      />

      <CurrentDecision query={decisionQuery} />

      <styled.section spaceY="2" aria-labelledby="advisor-history-title">
        <h2 id="advisor-history-title" className={eyebrow}>
          {legacyLive ? 'Ancien canal de recommandations' : SUPERSEDED_HISTORY_LABEL}
        </h2>
        {planSuperseded ? <SupersededNotice /> : null}

        <styled.details
          data-group="disclosure"
          borderBottomWidth="1px"
          borderColor="border/60"
          pb="4"
        >
          <summary className={historySummary}>
            <RobotPixelIcon size={15} aria-hidden="true" className={mutedIcon} />
            <styled.span flex="1">Plan d’investissement</styled.span>
            {plan?.generatedAt ? (
              <styled.time
                dateTime={plan.generatedAt}
                fontFamily="mono"
                fontSize="11px"
                color="muted.foreground"
              >
                {formatDateTime(plan.generatedAt)}
              </styled.time>
            ) : null}
            <ChevronDownPixelIcon size={14} aria-hidden="true" className={historyChevron} />
          </summary>
          <styled.div mt="2" pl="7">
            {planQuery.isPending ? (
              <PlanRowsLoading />
            ) : planQuery.data === undefined ? (
              <p className={mutedText}>Plan momentanément indisponible.</p>
            ) : plan === null ? (
              <p className={mutedText}>Aucun plan enregistré.</p>
            ) : rows.length === 0 ? (
              <p className={mutedText}>Aucune action dans ce plan.</p>
            ) : (
              <div>
                {rows.map(row => (
                  <AdvisorActionRow
                    key={row.key}
                    row={row}
                    expanded={expandedRow === row.key}
                    onToggle={() =>
                      setExpandedRow(current => (current === row.key ? null : row.key))
                    }
                  />
                ))}
              </div>
            )}
            {canRefreshPlan ? (
              <Button
                type="button"
                variant="outline"
                mt="4"
                minH="11"
                sm={{ minH: '9' }}
                onClick={() => generatePlanMutation.mutate()}
                disabled={generatePlanMutation.isPending}
              >
                <RefreshPixelIcon size={14} aria-hidden="true" />
                {generatePlanMutation.isPending ? 'Calcul en cours' : 'Actualiser l’ancien plan'}
              </Button>
            ) : null}
          </styled.div>
        </styled.details>

        <styled.details
          data-group="disclosure"
          borderBottomWidth="1px"
          borderColor="border/60"
          pb="4"
        >
          <summary className={historySummary}>
            <NotebookPixelIcon size={15} aria-hidden="true" className={mutedIcon} />
            <styled.span flex="1">Journal de décisions</styled.span>
            <styled.span fontFamily="mono" fontSize="11px" color="muted.foreground">
              {journalQuery.data?.items.length ?? 0}
            </styled.span>
            <ChevronDownPixelIcon size={14} aria-hidden="true" className={historyChevron} />
          </summary>
          <styled.div mt="3" spaceY="2" pl="7">
            <p className={mutedText}>
              Les réponses aux recommandations en cours s’enregistrent dans Investissements.
            </p>
            <Link to="/investissements" className={decisionLink}>
              Répondre dans Investissements
            </Link>
            {journalQuery.isPending ? (
              <p className={mutedText}>Chargement du journal…</p>
            ) : journalQuery.isError ? (
              <p className={mutedText}>Journal momentanément indisponible.</p>
            ) : (journalQuery.data?.items.length ?? 0) === 0 ? (
              <p className={mutedText}>Aucune décision enregistrée.</p>
            ) : (
              journalQuery.data?.items.map(entry => (
                <article key={entry.id} className={journalEntry}>
                  <div>
                    <styled.p textStyle="sm" color="foreground">
                      {DECISION_LABEL[entry.decision]}
                    </styled.p>
                    {entry.freeNote ? (
                      <styled.p mt="0.5" lineClamp="2" textStyle="xs" color="muted.foreground">
                        {entry.freeNote}
                      </styled.p>
                    ) : null}
                  </div>
                  <styled.time
                    dateTime={entry.decidedAt}
                    flexShrink="0"
                    fontFamily="mono"
                    fontSize="10px"
                    color="muted.foreground"
                  >
                    {formatDateTime(entry.decidedAt)}
                  </styled.time>
                </article>
              ))
            )}
          </styled.div>
        </styled.details>
      </styled.section>

      <styled.p maxW="3xl" textStyle="xs" lineHeight="relaxed" color="muted.foreground">
        Finance-OS prépare des recommandations. Il ne passe aucun ordre et ne transfère aucun fonds.
        Toute décision reste soumise à votre validation.
      </styled.p>

      {legacyLive ? (
        <AdvisorProfileDrawer
          open={profileOpen}
          onOpenChange={setProfileOpen}
          profile={strategyQuery.data?.strategy ?? null}
          buckets={strategyQuery.data?.buckets ?? []}
          isAdmin={isAdmin}
          isPending={updateProfileMutation.isPending}
          mutationError={updateProfileMutation.isError}
          onSubmit={input => updateProfileMutation.mutate(input)}
        />
      ) : null}
    </styled.div>
  )
}

/** The current decision, read from the decision system: the only source of recommendations. */
function CurrentDecision({ query }: { query: UseQueryResult<InvestmentsDecisionView> }) {
  const view = query.data
  const openCount = view ? openActionRecommendations(view).length : 0

  return (
    <styled.section
      borderYWidth="1px"
      borderColor="border/70"
      py="7"
      aria-labelledby="current-decision-title"
    >
      <h2 id="current-decision-title" className={eyebrow}>
        Recommandations en cours
      </h2>
      <styled.div mt="4">
        {view === undefined ? (
          query.isError ? (
            <UnavailableState label="Décision indisponible" onRetry={() => void query.refetch()} />
          ) : (
            <Status tone="progress" label="Chargement de la décision" />
          )
        ) : view.status === 'no_episode' ? (
          <styled.p textStyle="md" fontWeight="medium">
            Aucune décision calculée
          </styled.p>
        ) : (
          <>
            <Status
              tone={VERDICT_VIEW[view.headline.verdict].tone}
              label={VERDICT_VIEW[view.headline.verdict].label}
            />
            <styled.p mt="3" maxW="3xl" textStyle="lg" fontWeight="medium" lineHeight="snug">
              {view.headline.text}
            </styled.p>
            <styled.div mt="3">
              <Status
                tone={openCount > 0 ? 'attention' : 'neutral'}
                label={openActionsLabel(openCount)}
              />
            </styled.div>
          </>
        )}
      </styled.div>
      <styled.p mt="5" maxW="xl" textStyle="sm" lineHeight="relaxed" color="muted.foreground">
        Le système de décision est la seule source des recommandations. Vos réponses s’y
        enregistrent.
      </styled.p>
      <styled.div mt="4">
        <Button asChild variant="outline" minH="11" sm={{ minH: '9' }}>
          <Link to="/investissements">Ouvrir la décision</Link>
        </Button>
      </styled.div>
    </styled.section>
  )
}

/** The API answered 410: the legacy plan is retired, nothing failed. */
function SupersededNotice() {
  return (
    <styled.div role="status" borderLeftWidth="2px" borderColor="border" pl="3" py="1">
      <Status tone="neutral" label="Plan remplacé par le système de décision" />
      <styled.p mt="1" textStyle="sm" color="muted.foreground">
        Les recommandations en cours se lisent dans Investissements.
      </styled.p>
      <Link to="/investissements" className={decisionLink}>
        Ouvrir la décision
      </Link>
    </styled.div>
  )
}

function AdvisorActionRow({
  row,
  expanded,
  onToggle,
}: {
  row: AdvisorPlanRow
  expanded: boolean
  onToggle: () => void
}) {
  const detailId = `advisor-action-${row.key.replace(/[^a-zA-Z0-9_-]/g, '-')}`
  const badgeVariant =
    row.actionTone === 'positive'
      ? 'positive'
      : row.actionTone === 'attention'
        ? 'warning'
        : 'outline'

  return (
    <article className={actionRow}>
      <button
        type="button"
        className={actionRowButton}
        aria-expanded={expanded}
        aria-controls={detailId}
        onClick={onToggle}
      >
        <CurrencyAmount
          value={row.amount}
          currency={row.currency}
          decimals={0}
          unavailable="dash"
          textStyle="lg"
          fontWeight="medium"
          color="foreground"
        />
        <styled.span minW="0">
          <styled.span
            display="block"
            truncate
            textStyle="sm"
            fontWeight="medium"
            color="foreground"
          >
            {row.asset}
          </styled.span>
          <span className={actionMeta}>
            <span>{row.destination}</span>
            <span className={bucketTone({ bucket: row.bucket })}>{row.bucketLabel}</span>
          </span>
        </styled.span>
        <styled.span
          display="none"
          textStyle="xs"
          lineHeight="relaxed"
          color="muted.foreground"
          sm={{ display: 'block' }}
        >
          {row.shortReason}
        </styled.span>
        <styled.span display="flex" alignItems="center" justifyContent="flex-end" gap="2">
          <Badge variant={badgeVariant}>{row.actionLabel}</Badge>
          <ChevronDownPixelIcon size={13} aria-hidden="true" className={rowChevron({ expanded })} />
        </styled.span>
      </button>
      {expanded ? (
        <div id={detailId} className={actionDetail}>
          <div>
            <p className={detailLabel}>Pourquoi</p>
            <styled.p mt="1.5" lineHeight="relaxed" color="foreground">
              {row.shortReason}
            </styled.p>
            {row.caveat && row.caveat !== row.shortReason ? (
              <styled.p mt="1" lineHeight="relaxed" color="warning">
                {row.caveat}
              </styled.p>
            ) : null}
          </div>
          <div>
            <p className={detailLabel}>Allocation</p>
            <styled.p mt="1.5" color="muted.foreground">
              Cible {formatPercent(row.targetWeightPct)}
            </styled.p>
            <styled.p mt="1" color="muted.foreground">
              Actuelle {formatPercent(row.currentWeightPct)}
            </styled.p>
          </div>
          <div>
            <p className={detailLabel}>Données</p>
            <styled.p mt="1.5" color="foreground">
              {row.freshnessLabel}
            </styled.p>
            <styled.p mt="1" lineHeight="relaxed" color="muted.foreground">
              {row.amountKind === 'contribution'
                ? 'Montant d’apport proposé, sans exécution.'
                : row.amountKind === 'trade'
                  ? 'Montant indicatif soumis à validation.'
                  : 'Montant non déterminé.'}
            </styled.p>
          </div>
        </div>
      ) : null}
    </article>
  )
}

function PlanRowsLoading() {
  return (
    <output aria-label="Chargement des actions" className={loadingRows}>
      {[0, 1, 2].map(index => (
        <styled.div
          key={index}
          display="grid"
          minH="74px"
          gridTemplateColumns="88px 1fr auto"
          alignItems="center"
          gap="3"
        >
          <Skeleton h="5" w="16" />
          <styled.span spaceY="2">
            <Skeleton display="block" h="4" w="32" />
            <Skeleton display="block" h="3" w="24" bg="muted/70" />
          </styled.span>
          <Skeleton shape="pill" h="6" w="20" />
        </styled.div>
      ))}
    </output>
  )
}

function AdvisorLoading() {
  return (
    <styled.output display="block" spaceY="8" aria-label="Chargement de l’Advisor">
      <SkeletonBlock h="8" w="36" />
      <SkeletonBlock
        shape="flat"
        h="72"
        borderYWidth="1px"
        borderColor="border/60"
        bg="surface.1/35"
      />
    </styled.output>
  )
}
