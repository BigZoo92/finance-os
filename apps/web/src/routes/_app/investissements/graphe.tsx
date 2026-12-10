/**
 * Graphe du foyer — read-only explorer of the household temporal graph, a projection of the
 * decision journal that no decision reads. Every view is read "as known at" one instant
 * (`?knownAt=`, the API's own current instant when absent, so no render reads the clock): the
 * household exposure, one entity (`?entity=Type:id`, `?hops=1..3`) and what changed over a window
 * before that instant (`?days=`). Demo reads the graph the API builds in memory from the fictional
 * decisions; the admin reads the serving graph, and a switched-off or unreachable graph leaves
 * the decisions untouched.
 */
import { styled } from '@finance-os/styled-system/jsx'
import { Badge, Status } from '@finance-os/ui/components'
import { ChartNetworkPixelIcon } from '@finance-os/ui/icons/pixel'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { mutedText, sectionTitle } from '@/components/investments/decision-styles'
import { DecisionSubnav } from '@/components/investments/decision-subnav'
import {
  ChangesList,
  ChangesSection,
  ENTITY_SECTION_ID,
  EntityDetail,
  EntityIndex,
  ExposureView,
  GraphOffState,
  KnownAtControl,
  ProjectionStatus,
} from '@/components/investments/graph-explorer'
import { PageHeader } from '@/components/surfaces/page-header'
import { UnavailableState } from '@/components/surfaces/unavailable-state'
import type { AuthMode } from '@/features/auth-types'
import { loadAuthMode, useAuthMode } from '@/features/intelligence/auth-mode'
import {
  CHANGE_WINDOWS,
  type ChangeWindowDays,
  changesWindow,
  createEntityNamer,
  DEFAULT_CHANGE_WINDOW,
  DEFAULT_GRAPH_HOPS,
  ENTITY_KEY_PATTERN,
  type EntityNamer,
  endOfParisDay,
  GRAPH_HOPS,
  type GraphHops,
  type GraphSearch,
  graphFailureOf,
  normalizeInstant,
} from '@/features/intelligence/graph'
import {
  graphChangesQueryOptions,
  graphEntityQueryOptions,
  graphExposureQueryOptions,
  graphStatusQueryOptions,
} from '@/features/intelligence/query-options'
import { prefetchPanelQuery } from '@/features/route-prefetch'
import { useUtcToday } from '@/lib/use-utc-today'

// An unreadable param falls back to its default rather than failing the page.
const searchSchema = z.object({
  knownAt: z.string().max(40).transform(normalizeInstant).optional().catch(undefined),
  entity: z.string().max(270).regex(ENTITY_KEY_PATTERN).optional().catch(undefined),
  hops: z.literal(GRAPH_HOPS).optional().catch(undefined),
  days: z.literal(CHANGE_WINDOWS).optional().catch(undefined),
})

export const Route = createFileRoute('/_app/investissements/graphe')({
  staticData: { domain: 'finance' },
  validateSearch: (search): GraphSearch => searchSchema.parse(search),
  loaderDeps: ({ search }) => ({
    knownAt: search.knownAt,
    entity: search.entity,
    hops: search.hops,
    days: search.days,
  }),
  loader: async ({ context, deps }) => {
    const mode = await loadAuthMode(context.queryClient)
    if (!mode) return
    const { queryClient } = context
    const exposureOptions = graphExposureQueryOptions({ mode, knownAt: deps.knownAt })
    const exposureRead = prefetchPanelQuery(queryClient, exposureOptions)
    // Without a chosen instant, the changes end at the instant the API answered the exposure for.
    const anchorRead = deps.knownAt
      ? Promise.resolve(deps.knownAt)
      : exposureRead.then(() => queryClient.getQueryData(exposureOptions.queryKey)?.knownAt)
    await Promise.all([
      prefetchPanelQuery(queryClient, graphStatusQueryOptions({ mode })),
      exposureRead,
      deps.entity
        ? prefetchPanelQuery(
            queryClient,
            graphEntityQueryOptions({
              mode,
              entityKey: deps.entity,
              knownAt: deps.knownAt,
              hops: deps.hops ?? DEFAULT_GRAPH_HOPS,
            })
          )
        : null,
      anchorRead.then(anchor => {
        const window = changesWindow({ anchor, days: deps.days ?? DEFAULT_CHANGE_WINDOW })
        return window
          ? prefetchPanelQuery(queryClient, graphChangesQueryOptions({ mode, ...window }))
          : undefined
      }),
    ])
  },
  component: GraphPage,
})

function GraphPage() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const authMode = useAuthMode()
  const today = useUtcToday()
  const hops = search.hops ?? DEFAULT_GRAPH_HOPS
  const days = search.days ?? DEFAULT_CHANGE_WINDOW

  const statusQuery = useQuery(graphStatusQueryOptions({ mode: authMode }))
  const exposureQuery = useQuery(
    graphExposureQueryOptions({ mode: authMode, knownAt: search.knownAt })
  )
  const status = statusQuery.data
  const exposure = exposureQuery.data
  const nameOf = createEntityNamer(status?.entities)

  // The explorer state lives in the URL; moving within the page keeps the scroll position.
  const setSearch = (next: GraphSearch) => void navigate({ search: next, resetScroll: false })
  const chooseDay = (day: string) => {
    const knownAt = endOfParisDay(day)
    if (knownAt) setSearch({ ...search, knownAt })
  }
  const { knownAt: _chosen, ...now } = search

  const reads = [statusQuery, exposureQuery]
  const off =
    status?.enabled === false || reads.some(query => graphFailureOf(query.error) === 'disabled')
      ? 'disabled'
      : reads.some(
            query => query.data === undefined && graphFailureOf(query.error) === 'unavailable'
          )
        ? 'unavailable'
        : null
  const retryAll = () => {
    for (const query of reads) void query.refetch()
  }

  return (
    <styled.div spaceY="10">
      <styled.div spaceY="6">
        <PageHeader
          eyebrow="Investissements"
          icon={<ChartNetworkPixelIcon size={12} />}
          title="Graphe du foyer"
          description={
            <>
              Projection du journal des décisions, lisible telle que connue à une date passée.
              Aucune décision ne la lit.
              {authMode === 'demo' ? (
                <styled.span display="block" mt="1">
                  Démo : graphe construit à partir des décisions fictives.
                </styled.span>
              ) : null}
            </>
          }
          {...(authMode === 'demo' ? { status: <Badge variant="warning">Démo</Badge> } : {})}
        />
        <DecisionSubnav current="graph" />
      </styled.div>

      {off ? (
        <GraphOffState failure={off} onRetry={retryAll} />
      ) : (
        <>
          <KnownAtControl
            knownAt={search.knownAt}
            effective={exposureQuery.isPlaceholderData ? undefined : exposure}
            fallback={exposureQuery.isError ? 'Inconnu' : 'Chargement'}
            today={today}
            onChoose={chooseDay}
            onReset={() => setSearch(now)}
          />

          {status === undefined ? (
            statusQuery.isError ? (
              <UnavailableState
                label="État de la projection indisponible"
                onRetry={() => void statusQuery.refetch()}
              />
            ) : (
              <Status tone="progress" label="Chargement de la projection" />
            )
          ) : (
            <ProjectionStatus status={status} />
          )}

          {exposure === undefined ? (
            exposureQuery.isError ? (
              <UnavailableState
                label="Exposition indisponible"
                onRetry={() => void exposureQuery.refetch()}
              />
            ) : (
              <Status tone="progress" label="Chargement de l’exposition" />
            )
          ) : (
            <ExposureView
              exposure={exposure}
              nameOf={nameOf}
              search={search}
              stale={exposureQuery.isPlaceholderData}
            />
          )}

          <styled.section
            id={ENTITY_SECTION_ID}
            aria-labelledby="graph-entity-title"
            scrollMarginTop="24"
          >
            <h2 id="graph-entity-title" className={sectionTitle}>
              Explorer une entité
            </h2>
            <styled.div
              mt="4"
              display="grid"
              gap="8"
              lg={{ gridTemplateColumns: '18rem minmax(0, 1fr)', alignItems: 'start' }}
            >
              {status === undefined ? (
                statusQuery.isError ? (
                  <UnavailableState
                    label="Liste des entités indisponible"
                    onRetry={() => void statusQuery.refetch()}
                  />
                ) : (
                  <Status tone="progress" label="Chargement des entités" />
                )
              ) : (
                <EntityIndex
                  entities={status.entities}
                  truncated={status.entitiesTruncated}
                  nameOf={nameOf}
                  selected={search.entity}
                  search={search}
                />
              )}
              {search.entity ? (
                <EntityPanel
                  mode={authMode}
                  entityKey={search.entity}
                  knownAt={search.knownAt}
                  hops={hops}
                  nameOf={nameOf}
                  search={search}
                  onHopsChange={next => setSearch({ ...search, hops: next })}
                />
              ) : (
                <styled.p className={mutedText}>
                  Choisissez une entité pour voir son historique, ses sources et son voisinage.
                </styled.p>
              )}
            </styled.div>
          </styled.section>

          <ChangesSection days={days} onDaysChange={next => setSearch({ ...search, days: next })}>
            <ChangesPanel
              mode={authMode}
              anchor={search.knownAt ?? exposure?.knownAt}
              anchorPending={exposureQuery.isPlaceholderData && !search.knownAt}
              anchorFailed={exposure === undefined && exposureQuery.isError}
              days={days}
              nameOf={nameOf}
              onRetryAnchor={() => void exposureQuery.refetch()}
            />
          </ChangesSection>
        </>
      )}
    </styled.div>
  )
}

function EntityPanel({
  mode,
  entityKey,
  knownAt,
  hops,
  nameOf,
  search,
  onHopsChange,
}: {
  mode: AuthMode | undefined
  entityKey: string
  knownAt: string | undefined
  hops: GraphHops
  nameOf: EntityNamer
  search: GraphSearch
  onHopsChange: (hops: GraphHops) => void
}) {
  const entityQuery = useQuery(graphEntityQueryOptions({ mode, entityKey, knownAt, hops }))
  const entity = entityQuery.data
  if (entity !== undefined) {
    return (
      <EntityDetail
        entity={entity}
        nameOf={nameOf}
        search={search}
        hops={hops}
        onHopsChange={onHopsChange}
        stale={entityQuery.isPlaceholderData}
      />
    )
  }
  if (!entityQuery.isError) return <Status tone="progress" label="Chargement de l’entité" />
  if (graphFailureOf(entityQuery.error) === 'not_found') {
    return (
      <div>
        <Status tone="neutral" label="Entité introuvable dans le graphe" />
        <styled.p mt="2" className={mutedText}>
          Choisissez une autre entité dans la liste.
        </styled.p>
      </div>
    )
  }
  return <UnavailableState label="Entité indisponible" onRetry={() => void entityQuery.refetch()} />
}

function ChangesPanel({
  mode,
  anchor,
  anchorPending,
  anchorFailed,
  days,
  nameOf,
  onRetryAnchor,
}: {
  mode: AuthMode | undefined
  /** The effective instant: chosen, or the one the API answered the exposure for. */
  anchor: string | undefined
  anchorPending: boolean
  anchorFailed: boolean
  days: ChangeWindowDays
  nameOf: EntityNamer
  onRetryAnchor: () => void
}) {
  const window = changesWindow({ anchor, days })
  const changesQuery = useQuery({
    ...graphChangesQueryOptions({ mode, from: window?.from ?? '', to: window?.to ?? '' }),
    enabled: window !== null,
  })
  const changes = changesQuery.data
  if (changes !== undefined) {
    return (
      <ChangesList
        changes={changes}
        nameOf={nameOf}
        stale={changesQuery.isPlaceholderData || anchorPending}
      />
    )
  }
  if (window === null && anchorFailed) {
    return <UnavailableState label="Changements indisponibles" onRetry={onRetryAnchor} />
  }
  if (changesQuery.isError) {
    return (
      <UnavailableState
        label="Changements indisponibles"
        onRetry={() => void changesQuery.refetch()}
      />
    )
  }
  return <Status tone="progress" label="Chargement des changements" />
}
