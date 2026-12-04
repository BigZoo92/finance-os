import type { InvestmentsDecisionView } from '@finance-os/api-contract/intelligence'
import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import {
  Amount,
  Badge,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Freshness,
  Input,
  PercentChange,
  Progress,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Status,
  ValuationState,
} from '@finance-os/ui/components'
import { RefreshPixelIcon, SearchPixelIcon, TrendingPixelIcon } from '@finance-os/ui/icons/pixel'
import { type UseQueryResult, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import { useMemo, useRef, useState } from 'react'
import { z } from 'zod'
import { PositionsTable } from '@/components/data/positions-table'
import { AdviceKinds } from '@/components/investments/advice-kinds'
import { DecisionHistory } from '@/components/investments/decision-history'
import { CapitalStrip, DecisionVerdict } from '@/components/investments/decision-overview'
import {
  EvidenceStrip,
  MetaComparison,
  MissingData,
  PlanSummary,
} from '@/components/investments/decision-plan'
import {
  AccountActions,
  DecisionMethod,
  FlashPanel,
  GeneralRecommendations,
  SelfEvaluation,
  WithdrawnList,
} from '@/components/investments/decision-sections'
import { DecisionSubnav } from '@/components/investments/decision-subnav'
import { PersonalEmptyState } from '@/components/personal/personal-ux'
import { PageHeader } from '@/components/surfaces/page-header'
import { UnavailableState } from '@/components/surfaces/unavailable-state'
import { authMeQueryOptions } from '@/features/auth-query-options'
import type { AuthMode } from '@/features/auth-types'
import { resolveAuthViewState } from '@/features/auth-view-state'
import { dashboardSummaryQueryOptionsWithMode } from '@/features/dashboard-query-options'
import type { DashboardRange } from '@/features/dashboard-types'
import { EXTERNAL_PROVIDER_NO_HOLDINGS_DETAIL } from '@/features/external-investments/holdings-state'
import {
  externalInvestmentsPositionsQueryOptionsWithMode,
  externalInvestmentsSummaryQueryOptionsWithMode,
} from '@/features/external-investments/query-options'
import type { ExternalInvestmentAssetClass } from '@/features/external-investments/types'
import { postDecisionCycle } from '@/features/intelligence/api'
import { cycleResultView } from '@/features/intelligence/labels'
import {
  decisionEpisodesQueryOptions,
  decisionViewQueryOptions,
  intelligenceQueryKeys,
} from '@/features/intelligence/query-options'
import {
  buildInvestmentsViewModel,
  type InvestmentPositionRow,
} from '@/features/investments/view-model'
import { prefetchPanelQuery } from '@/features/route-prefetch'
import { ApiRequestError } from '@/lib/api'
import { toErrorMessage } from '@/lib/format'

const searchSchema = z.object({
  range: z.enum(['7d', '30d', '90d']).optional(),
  provider: z.string().optional(),
  account: z.string().optional(),
  assetClass: z.string().optional(),
  q: z.string().optional(),
  /** Opened decision episode; absent means the current decision. */
  decision: z.string().min(1).max(64).optional(),
})

const resolveRange = (value: string | undefined): DashboardRange => {
  return value === '7d' || value === '90d' ? value : '30d'
}

const providerLabel = (provider: string) => {
  if (provider === 'ibkr') return 'IBKR'
  if (provider === 'binance') return 'Binance'
  if (provider === 'powens') return 'Powens'
  if (provider === 'manual') return 'Manuel'
  return provider
}

const assetClassLabel = (assetClass: ExternalInvestmentAssetClass) => {
  if (assetClass === 'equity') return 'Actions'
  if (assetClass === 'etf') return 'ETF'
  if (assetClass === 'crypto') return 'Crypto'
  if (assetClass === 'stablecoin') return 'Stablecoins'
  if (assetClass === 'fund') return 'Fonds'
  if (assetClass === 'bond') return 'Obligations'
  if (assetClass === 'commodity') return 'Matières premières'
  if (assetClass === 'cash') return 'Liquidités'
  return 'Non classé'
}

export const Route = createFileRoute('/_app/investissements/')({
  validateSearch: search => searchSchema.parse(search),
  loaderDeps: ({ search }) => ({ range: resolveRange(search.range), decision: search.decision }),
  loader: async ({ context, deps }) => {
    const auth = await context.queryClient.fetchQuery(authMeQueryOptions())
    const mode: AuthMode | undefined =
      auth.mode === 'admin' ? 'admin' : auth.mode === 'demo' ? 'demo' : undefined
    if (!mode) return
    // One source per query: a failing provider leaves the others visible, flagged as partial.
    // The decision is read from the API in both modes (the demo is computed there).
    await Promise.all([
      prefetchPanelQuery(
        context.queryClient,
        decisionViewQueryOptions({ mode, episodeId: deps.decision })
      ),
      prefetchPanelQuery(context.queryClient, decisionEpisodesQueryOptions({ mode })),
      prefetchPanelQuery(
        context.queryClient,
        dashboardSummaryQueryOptionsWithMode({ range: deps.range, mode })
      ),
      prefetchPanelQuery(
        context.queryClient,
        externalInvestmentsSummaryQueryOptionsWithMode({ mode })
      ),
      prefetchPanelQuery(
        context.queryClient,
        externalInvestmentsPositionsQueryOptionsWithMode({ mode })
      ),
    ])
  },
  component: InvestissementsPage,
})

const eyebrow = css({
  fontFamily: 'mono',
  fontSize: '11px',
  textTransform: 'uppercase',
  letterSpacing: '0.16em',
  color: 'muted.foreground',
})

// `divide-y divide-border`: a rule between rows, none around the list.
const dividedList = css({
  '& > :not(:last-child)': { borderBottomWidth: '1px', borderColor: 'border' },
})

const allocationRow = css({
  display: 'grid',
  gap: '2',
  py: '4',
  sm: { gridTemplateColumns: '8rem 1fr auto', alignItems: 'center', gap: '4' },
})

const allocationAmount = css({ textStyle: 'sm', sm: { minW: '24', textAlign: 'right' } })

const detailList = css({
  borderYWidth: '1px',
  borderColor: 'border',
  textStyle: 'sm',
  '& > :not(:last-child)': { borderBottomWidth: '1px', borderColor: 'border' },
})

const detailRow = css({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: '4',
  py: '3',
})

const detailLabel = css({ color: 'muted.foreground' })

// The decision leads the page: the known value stays prominent without a hero figure.
const totalAmount = css({
  mt: '2',
  display: 'block',
  textStyle: '3xl',
  fontWeight: 'semibold',
  sm: { textStyle: '4xl' },
})

const sectionHeading = css({ textStyle: 'lg', fontWeight: 'semibold' })

const backLink = css({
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

const pnlAmount = css({ mt: '2', display: 'block', textStyle: '2xl', fontWeight: 'semibold' })

const filterGrid = css({
  display: 'grid',
  gap: '2',
  sm: { gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' },
  lg: { gridTemplateColumns: '12rem 9rem 9rem 9rem' },
})

const searchIcon = css({
  pointerEvents: 'none',
  position: 'absolute',
  left: '3',
  top: '50%',
  translate: '0 -50%',
  color: 'muted.foreground',
})

// The trigger recipe owns `width: fit-content`; a `min-width` stretches it to the
// field without racing that atom (max(fit-content, 100%) is the field width).

const loadingStatus = css({ borderYWidth: '1px', borderColor: 'border', py: '8' })

const visuallyHidden = css({ srOnly: true })

function AllocationList({
  allocations,
}: {
  allocations: ReturnType<typeof buildInvestmentsViewModel>['providerAllocation']
}) {
  if (allocations.length === 0) {
    return (
      <styled.p py="6" textStyle="sm" color="muted.foreground">
        Répartition indisponible
      </styled.p>
    )
  }

  return (
    <div className={dividedList}>
      {allocations.map(allocation => (
        <div key={allocation.key} className={allocationRow}>
          <styled.p textStyle="sm" fontWeight="medium">
            {allocation.label}
          </styled.p>
          <Progress value={allocation.weightPct} label={allocation.label} showValue />
          <Amount value={allocation.value} decimals={0} className={allocationAmount} />
        </div>
      ))}
    </div>
  )
}

function PositionDetail({
  position,
  onClose,
}: {
  position: InvestmentPositionRow | null
  onClose: () => void
}) {
  return (
    <Dialog open={position !== null} onOpenChange={open => !open && onClose()}>
      <DialogContent
        smDown={{
          bottom: '0',
          left: '0',
          top: 'auto',
          w: 'full',
          maxW: 'none',
          translate: '0 0',
          roundedBottom: '0',
        }}
      >
        {position ? (
          <>
            <DialogHeader>
              <DialogTitle>{position.asset}</DialogTitle>
              <DialogDescription>
                {providerLabel(position.provider)}
                {position.account ? `, ${position.account}` : ''}
              </DialogDescription>
            </DialogHeader>
            <dl className={detailList}>
              <div className={detailRow}>
                <dt className={detailLabel}>Valeur</dt>
                <dd>
                  <Amount value={position.value} />
                </dd>
              </div>
              <div className={detailRow}>
                <dt className={detailLabel}>Coût d’acquisition</dt>
                <dd>
                  <Amount value={position.costBasis} />
                </dd>
              </div>
              <div className={detailRow}>
                <dt className={detailLabel}>P&amp;L</dt>
                <styled.dd textAlign="right">
                  <Amount value={position.pnlAmount} signed />
                  <PercentChange value={position.pnlPercent} decimals={1} mt="1" />
                </styled.dd>
              </div>
              <div className={detailRow}>
                <dt className={detailLabel}>Classe</dt>
                <dd>{assetClassLabel(position.assetClass)}</dd>
              </div>
              <div className={detailRow}>
                <dt className={detailLabel}>Valorisation</dt>
                <dd>
                  <ValuationState state={position.valuationState} />
                </dd>
              </div>
              <div className={detailRow}>
                <dt className={detailLabel}>Mise à jour</dt>
                <dd>
                  <Freshness asOf={position.valuedAt} />
                </dd>
              </div>
            </dl>
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="outline">
                  Fermer
                </Button>
              </DialogClose>
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

const isNotFound = (error: unknown) => error instanceof ApiRequestError && error.status === 404

/**
 * The decision of one episode, in reading order: verdict and evidence, capital really available,
 * what to do now and this month, what each piece of advice rests on (household rule, model
 * suggestion, promoted strategy, abstention), why the plan beats its alternatives, what data is
 * missing, then
 * the detail by account (with the owner's answers), Flash and how the decision was reached.
 */
function DecisionPanel({
  viewQuery,
  episodeId,
  isAdmin,
  onRunCycle,
  cyclePending,
}: {
  viewQuery: UseQueryResult<InvestmentsDecisionView>
  episodeId: string | undefined
  isAdmin: boolean
  onRunCycle: () => void
  cyclePending: boolean
}) {
  const view = viewQuery.data
  const retry = () => void viewQuery.refetch()

  if (view === undefined) {
    if (viewQuery.isError && episodeId && isNotFound(viewQuery.error)) {
      return (
        <PersonalEmptyState
          title="Décision introuvable"
          description="Cette décision n’existe pas dans le journal."
          action={
            <Button asChild variant="outline">
              <Link to="/investissements" search={({ decision: _opened, ...rest }) => rest}>
                Voir la décision en cours
              </Link>
            </Button>
          }
        />
      )
    }
    // Admin or demo, a failed read never falls back to figures from elsewhere.
    if (viewQuery.isError) {
      return <UnavailableState label="Décision indisponible" onRetry={retry} />
    }
    return <Status tone="progress" label="Chargement de la décision" className={loadingStatus} />
  }

  if (view.status === 'no_episode') {
    return (
      <PersonalEmptyState
        title="Aucune décision calculée"
        description={
          isAdmin
            ? 'Un cycle de décision produit le verdict, les actions par compte et leurs explications.'
            : 'Aucune décision n’est disponible pour le moment.'
        }
        {...(isAdmin
          ? {
              action: (
                <Button type="button" onClick={onRunCycle} disabled={cyclePending}>
                  <RefreshPixelIcon size={14} aria-hidden="true" />
                  {cyclePending ? 'Cycle en cours' : 'Lancer un cycle de décision'}
                </Button>
              ),
            }
          : {})}
      />
    )
  }

  const canRespond = isAdmin && view.mode === 'admin'
  return (
    <styled.div spaceY="10">
      {episodeId ? (
        <Link
          to="/investissements"
          search={({ decision: _opened, ...rest }) => rest}
          className={backLink}
        >
          Voir la décision en cours
        </Link>
      ) : null}
      {viewQuery.isError ? (
        <UnavailableState
          label="Actualisation impossible, décision précédente affichée"
          onRetry={retry}
        />
      ) : null}
      <DecisionVerdict view={view} historical={episodeId !== undefined} />
      <EvidenceStrip meta={view.meta} />
      <CapitalStrip capital={view.capital} />
      <PlanSummary view={view} />
      <AdviceKinds view={view} />
      <MetaComparison meta={view.meta} />
      <MissingData view={view} />
      <AccountActions accounts={view.accounts} canRespond={canRespond} meta={view.meta} />
      <GeneralRecommendations
        recommendations={view.general}
        canRespond={canRespond}
        meta={view.meta}
      />
      <styled.div display="grid" gap="10" lg={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
        <WithdrawnList withdrawn={view.withdrawn} />
        <FlashPanel flash={view.flash} />
      </styled.div>
      <DecisionMethod view={view} />
    </styled.div>
  )
}

function InvestissementsPage() {
  const {
    range: searchRange,
    provider = 'all',
    account = 'all',
    assetClass = 'all',
    q = '',
    decision,
  } = Route.useSearch()
  const range = resolveRange(searchRange)
  const navigate = Route.useNavigate()
  const queryClient = useQueryClient()
  const [selectedPosition, setSelectedPosition] = useState<InvestmentPositionRow | null>(null)
  const positionTriggerRef = useRef<HTMLButtonElement | null>(null)

  const authQuery = useQuery(authMeQueryOptions())
  const authViewState = resolveAuthViewState({
    isPending: authQuery.isPending,
    ...(authQuery.data?.mode ? { mode: authQuery.data.mode } : {}),
  })
  const authMode: AuthMode | undefined =
    authViewState === 'admin' ? 'admin' : authViewState === 'demo' ? 'demo' : undefined
  const isAdmin = authMode === 'admin'

  const decisionQuery = useQuery(decisionViewQueryOptions({ mode: authMode, episodeId: decision }))
  const episodesQuery = useQuery(decisionEpisodesQueryOptions({ mode: authMode }))
  // Admin only: the button is never rendered in demo, where the API refuses the cycle.
  const cycleMutation = useMutation({
    mutationFn: postDecisionCycle,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: intelligenceQueryKeys.all }),
  })
  const runCycle = () => cycleMutation.mutate()
  const cycleResult = cycleMutation.data ? cycleResultView(cycleMutation.data) : null
  const decisionView = decisionQuery.data

  const summaryQuery = useQuery(
    dashboardSummaryQueryOptionsWithMode({ range, ...(authMode ? { mode: authMode } : {}) })
  )
  const externalSummaryQuery = useQuery(
    externalInvestmentsSummaryQueryOptionsWithMode(authMode ? { mode: authMode } : {})
  )
  const externalPositionsQuery = useQuery(
    externalInvestmentsPositionsQueryOptionsWithMode(authMode ? { mode: authMode } : {})
  )

  const model = useMemo(
    () =>
      buildInvestmentsViewModel({
        summary: summaryQuery.data,
        externalPositions: externalPositionsQuery.data?.items ?? [],
        externalBundle: externalSummaryQuery.data?.bundle,
        externalConnections: externalSummaryQuery.data?.status.connections,
      }),
    [
      externalPositionsQuery.data?.items,
      externalSummaryQuery.data?.bundle,
      externalSummaryQuery.data?.status.connections,
      summaryQuery.data,
    ]
  )

  const providerOptions = ['all', ...new Set(model.positions.map(position => position.provider))]
  const accountOptions = [
    'all',
    ...new Set(model.positions.flatMap(position => (position.account ? [position.account] : []))),
  ]
  const assetClassOptions = [
    'all',
    ...new Set(model.positions.map(position => position.assetClass)),
  ]
  const normalizedQuery = q.trim().toLowerCase()
  const filteredPositions = model.positions.filter(position => {
    const matchesProvider = provider === 'all' || position.provider === provider
    const matchesAccount = account === 'all' || position.account === account
    const matchesAssetClass = assetClass === 'all' || position.assetClass === assetClass
    const matchesSearch =
      normalizedQuery.length === 0 ||
      `${position.asset} ${position.symbol ?? ''}`.toLowerCase().includes(normalizedQuery)
    return matchesProvider && matchesAccount && matchesAssetClass && matchesSearch
  })
  const updateSearch = (
    next: Partial<{ provider: string; account: string; assetClass: string; q: string }>
  ) =>
    navigate({
      search: {
        range,
        provider: next.provider ?? provider,
        account: next.account ?? account,
        assetClass: next.assetClass ?? assetClass,
        q: next.q ?? q,
        ...(decision ? { decision } : {}),
      },
    })

  const isPending =
    authQuery.isPending ||
    summaryQuery.isPending ||
    externalSummaryQuery.isPending ||
    externalPositionsQuery.isPending
  const hasError =
    summaryQuery.isError || externalSummaryQuery.isError || externalPositionsQuery.isError
  const sourceQueries = [summaryQuery, externalSummaryQuery, externalPositionsQuery]
  // A source without data leaves the figures computed from the others: flag them as partial.
  const sourceUnavailable = sourceQueries.some(query => query.isError && query.data === undefined)
  const retryFailedSources = () => {
    for (const query of sourceQueries) {
      if (query.isError) void query.refetch()
    }
  }
  const dataStatus = externalSummaryQuery.data?.dataStatus
  const closePositionDetail = () => {
    setSelectedPosition(null)
    window.requestAnimationFrame(() => positionTriggerRef.current?.focus())
  }

  return (
    <styled.div spaceY="10">
      <styled.div spaceY="6">
        <PageHeader
          eyebrow="Portefeuille"
          icon={<TrendingPixelIcon size={12} />}
          title="Investissements"
          {...(authMode === 'demo'
            ? {
                description:
                  'Démo en lecture seule : répondre aux recommandations et lancer un cycle de décision sont réservés au mode admin.',
                status: <Badge variant="warning">Démo</Badge>,
              }
            : {})}
          {...(isAdmin && decisionView?.status !== 'no_episode'
            ? {
                actions: (
                  <Button
                    type="button"
                    variant="outline"
                    minH="11"
                    sm={{ minH: '9' }}
                    onClick={runCycle}
                    disabled={cycleMutation.isPending}
                  >
                    <RefreshPixelIcon size={14} aria-hidden="true" />
                    {cycleMutation.isPending ? 'Cycle en cours' : 'Lancer un cycle'}
                  </Button>
                ),
              }
            : {})}
        />
        {/* Report, performance, Flash, simulation and the decision settings (read-only in demo). */}
        <DecisionSubnav current="decision" />
      </styled.div>

      {cycleResult ? (
        <styled.output display="block">
          <Status tone={cycleResult.tone} label={cycleResult.label} />
        </styled.output>
      ) : null}
      {cycleMutation.isError ? (
        <styled.p textStyle="sm" color="negative" role="alert">
          Cycle de décision impossible. {toErrorMessage(cycleMutation.error)}
        </styled.p>
      ) : null}

      <DecisionPanel
        viewQuery={decisionQuery}
        episodeId={decision}
        isAdmin={isAdmin}
        onRunCycle={runCycle}
        cyclePending={cycleMutation.isPending}
      />

      <DecisionHistory
        list={episodesQuery.data}
        isPending={episodesQuery.isPending}
        isError={episodesQuery.isError}
        onRetry={() => void episodesQuery.refetch()}
        openedEpisodeId={decision}
      />

      <styled.section aria-labelledby="performance-title" spaceY="6">
        <styled.div
          display="flex"
          flexDirection="column"
          gap="3"
          sm={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' }}
        >
          <div>
            <h2 id="performance-title" className={sectionHeading}>
              Performance
            </h2>
            <styled.div mt="2">
              {dataStatus?.status === 'degraded' ? (
                <Status tone="attention" label="Données partielles" />
              ) : hasError ? (
                <Status tone="attention" label="Une source est indisponible" />
              ) : isPending ? (
                <Status tone="progress" label="Chargement" />
              ) : (
                <Status tone="positive" label="Portefeuille consolidé" />
              )}
            </styled.div>
          </div>
          {hasError ? (
            <Button type="button" variant="outline" onClick={retryFailedSources}>
              Réessayer
            </Button>
          ) : null}
        </styled.div>

        {decisionView?.status === 'ready' ? (
          <SelfEvaluation selfEvaluation={decisionView.selfEvaluation} />
        ) : null}

        <styled.section borderYWidth="1px" borderColor="border" py="6">
          <styled.div
            display="grid"
            gap="6"
            md={{
              gridTemplateColumns: 'minmax(0, 1.3fr) minmax(15rem, 0.7fr)',
              alignItems: 'flex-end',
            }}
          >
            <div>
              <p className={eyebrow}>Valeur connue</p>
              <Amount value={model.totalKnownValue} decimals={0} className={totalAmount} />
              <styled.div mt="3" display="flex" flexWrap="wrap" columnGap="5" rowGap="2">
                <Freshness asOf={externalSummaryQuery.data?.generatedAt} />
                {sourceUnavailable && model.totalKnownValue !== null ? (
                  <Status tone="attention" label="Total partiel" />
                ) : null}
                {model.unknownValueCount > 0 ? (
                  <Status
                    tone="attention"
                    label={`${model.unknownValueCount} valorisation${model.unknownValueCount > 1 ? 's' : ''} inconnue${model.unknownValueCount > 1 ? 's' : ''}`}
                  />
                ) : null}
              </styled.div>
            </div>
            <styled.div
              borderLeftWidth="1px"
              borderColor="border"
              pl="5"
              mdDown={{ borderLeftWidth: '0', borderTopWidth: '1px', pl: '0', pt: '5' }}
            >
              <styled.p textStyle="sm" color="muted.foreground">
                P&amp;L calculable
              </styled.p>
              <Amount value={model.totalPnlKnown} signed decimals={0} className={pnlAmount} />
              <styled.p mt="2" textStyle="xs" color="muted.foreground">
                {sourceUnavailable
                  ? 'Couverture partielle'
                  : model.unknownPnlCount > 0
                    ? `${model.unknownPnlCount} position${model.unknownPnlCount > 1 ? 's' : ''} sans P&L fiable`
                    : 'Toutes les positions sont couvertes'}
              </styled.p>
            </styled.div>
          </styled.div>
        </styled.section>

        <styled.div
          display="grid"
          gap="8"
          lg={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}
        >
          <section>
            <styled.h3 textStyle="md" fontWeight="semibold">
              Par source
            </styled.h3>
            <AllocationList allocations={model.providerAllocation} />
          </section>
          <section>
            <styled.h3 textStyle="md" fontWeight="semibold">
              Par classe d’actifs
            </styled.h3>
            <AllocationList allocations={model.assetClassAllocation} />
          </section>
        </styled.div>
      </styled.section>

      <styled.section spaceY="4">
        <styled.div
          display="flex"
          flexDirection="column"
          gap="3"
          lg={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' }}
        >
          <div>
            <styled.h2 textStyle="lg" fontWeight="semibold">
              Positions
            </styled.h2>
            <styled.p mt="1" textStyle="sm" color="muted.foreground">
              {filteredPositions.length} affichée{filteredPositions.length !== 1 ? 's' : ''}
            </styled.p>
          </div>
          <div className={filterGrid}>
            <styled.label position="relative" htmlFor="investment-search">
              <span className={visuallyHidden}>Rechercher un actif</span>
              <SearchPixelIcon size={14} className={searchIcon} />
              <Input
                id="investment-search"
                value={q}
                onChange={event => updateSearch({ q: event.target.value })}
                placeholder="Rechercher"
                pl="9"
              />
            </styled.label>
            <Select
              value={provider}
              onValueChange={value => updateSearch({ provider: value, account: 'all' })}
            >
              <SelectTrigger w="full" aria-label="Filtrer par source">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {providerOptions.map(value => (
                  <SelectItem key={value} value={value}>
                    {value === 'all' ? 'Toutes sources' : providerLabel(value)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={account} onValueChange={value => updateSearch({ account: value })}>
              <SelectTrigger w="full" aria-label="Filtrer par compte">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {accountOptions.map(value => (
                  <SelectItem key={value} value={value}>
                    {value === 'all' ? 'Tous comptes' : value}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={assetClass} onValueChange={value => updateSearch({ assetClass: value })}>
              <SelectTrigger w="full" aria-label="Filtrer par classe">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {assetClassOptions.map(value => (
                  <SelectItem key={value} value={value}>
                    {value === 'all'
                      ? 'Toutes classes'
                      : assetClassLabel(value as ExternalInvestmentAssetClass)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </styled.div>

        {model.emptyProviders.length > 0 ? (
          <styled.ul display="flex" flexWrap="wrap" columnGap="5" rowGap="2">
            {model.emptyProviders.map(item => (
              <li key={item.provider}>
                <Status
                  tone="neutral"
                  label={`${item.label} · ${EXTERNAL_PROVIDER_NO_HOLDINGS_DETAIL}`}
                />
              </li>
            ))}
          </styled.ul>
        ) : null}

        {isPending && model.positions.length === 0 ? (
          <Status tone="progress" label="Chargement des positions" className={loadingStatus} />
        ) : hasError && model.positions.length === 0 ? (
          <PersonalEmptyState
            title="Positions indisponibles"
            description="Une ou plusieurs sources ne répondent pas. Le reste du cockpit reste accessible."
          />
        ) : filteredPositions.length === 0 ? (
          <PersonalEmptyState
            title="Aucune position"
            description={
              model.positions.length === 0 && model.emptyProviders.length > 0
                ? 'Les sources connectées ont été synchronisées sans détecter d’avoir.'
                : 'Aucune position ne correspond à ces filtres.'
            }
          />
        ) : (
          <PositionsTable
            positions={filteredPositions}
            onSelect={(position, trigger) => {
              positionTriggerRef.current = trigger
              setSelectedPosition(position)
            }}
          />
        )}
      </styled.section>

      <PositionDetail position={selectedPosition} onClose={closePositionDetail} />
    </styled.div>
  )
}
