import type { HeatmapKind } from '@finance-os/rift/analytics'
import { type Role, ROLES } from '@finance-os/rift/static'
import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { Button, SegmentedControl } from '@finance-os/ui/components'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { type GamesSearch, prefetchRift, riftQueries, useRiftScope } from '@/domains/rift/api'
import { HeatmapMap } from '@/domains/rift/components/charts'
import { GameTable } from '@/domains/rift/components/game-table'
import {
  Method,
  mono,
  QueryView,
  Section,
  SourceLine,
  pageTitle,
} from '@/domains/rift/components/primitives'
import { ROLE_FR } from '@/domains/rift/format'

const HEATMAP_KINDS: { value: HeatmapKind; label: string }[] = [
  { value: 'presence', label: 'Présence' },
  { value: 'kills', label: 'Kills' },
  { value: 'deaths', label: 'Morts' },
  { value: 'objectives', label: 'Objectifs' },
]

type Search = GamesSearch & { heat?: HeatmapKind | undefined }

const control = css({ minH: '11' })

const toInt = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value)
    ? value
    : typeof value === 'string' && /^\d+$/.test(value)
      ? Number(value)
      : undefined

export const Route = createFileRoute('/_app/rift/parties/')({
  staticData: { domain: 'rift' },
  validateSearch: (search: Record<string, unknown>): Search => {
    const result: Search = {}
    const championId = toInt(search.championId)
    if (championId !== undefined) result.championId = championId
    if (typeof search.role === 'string' && (ROLES as readonly string[]).includes(search.role))
      result.role = search.role as Role
    if (typeof search.patch === 'string' && /^\d+\.\d+$/.test(search.patch))
      result.patch = search.patch
    if (search.result === 'win' || search.result === 'loss') result.result = search.result
    const offset = toInt(search.offset)
    if (offset !== undefined) result.offset = offset
    if (HEATMAP_KINDS.some(kind => kind.value === search.heat))
      result.heat = search.heat as HeatmapKind
    return result
  },
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps }) => {
    const { heat, ...games } = deps
    return prefetchRift(context.queryClient, scope => [
      riftQueries.games(scope, games),
      riftQueries.heatmap(scope, heat ?? 'presence', games.championId),
    ])
  },
  component: LibraryPage,
})

function LibraryPage() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const { heat, ...gameSearch } = search
  const scope = useRiftScope()
  const games = useQuery(riftQueries.games(scope, gameSearch))
  const heatmap = useQuery(riftQueries.heatmap(scope, heat ?? 'presence', gameSearch.championId))
  const setSearch = (patch: Partial<Search>) =>
    void navigate({ search: previous => ({ ...previous, ...patch, offset: undefined }) })

  return (
    <QueryView query={games} label="Bibliothèque">
      {data => (
        <>
          <styled.header display="grid" gap="3">
            <h1 className={pageTitle}>Bibliothèque des parties</h1>
            <SourceLine provenance={data.provenance} source={data.source} />
          </styled.header>

          <Section id="rift-library" title={`${data.total} parties`}>
            <styled.form
              display="flex"
              flexWrap="wrap"
              gap="3"
              alignItems="end"
              onSubmit={event => event.preventDefault()}
            >
              <styled.label display="grid" gap="1" textStyle="xs">
                Champion
                <select
                  className={control}
                  value={search.championId ?? ''}
                  onChange={event =>
                    setSearch({
                      championId: event.target.value ? Number(event.target.value) : undefined,
                    })
                  }
                >
                  <option value="">Tous</option>
                  {data.facets.champions.map(champion => (
                    <option key={champion.championId} value={champion.championId}>
                      {champion.name} ({champion.games})
                    </option>
                  ))}
                </select>
              </styled.label>
              <styled.label display="grid" gap="1" textStyle="xs">
                Rôle
                <select
                  className={control}
                  value={search.role ?? ''}
                  onChange={event =>
                    setSearch({ role: (event.target.value || undefined) as Role | undefined })
                  }
                >
                  <option value="">Tous</option>
                  {data.facets.roles.map(role => (
                    <option key={role} value={role}>
                      {ROLE_FR[role]}
                    </option>
                  ))}
                </select>
              </styled.label>
              <styled.label display="grid" gap="1" textStyle="xs">
                Patch
                <select
                  className={control}
                  value={search.patch ?? ''}
                  onChange={event => setSearch({ patch: event.target.value || undefined })}
                >
                  <option value="">Tous</option>
                  {data.facets.patches.map(patch => (
                    <option key={patch} value={patch}>
                      {patch}
                    </option>
                  ))}
                </select>
              </styled.label>
              <SegmentedControl
                aria-label="Résultat"
                size="sm"
                value={search.result ?? 'all'}
                onChange={next => setSearch({ result: next === 'all' ? undefined : next })}
                options={[
                  { value: 'all', label: 'Toutes' },
                  { value: 'win', label: 'Victoires' },
                  { value: 'loss', label: 'Défaites' },
                ]}
              />
            </styled.form>
            <GameTable games={data.items} caption="Parties filtrées" />
            <styled.div display="flex" gap="3" alignItems="center">
              <Button
                type="button"
                size="sm"
                className={control}
                variant="outline"
                disabled={data.offset === 0}
                onClick={() =>
                  void navigate({
                    search: previous => ({
                      ...previous,
                      offset: Math.max(0, data.offset - data.limit) || undefined,
                    }),
                  })
                }
              >
                Plus récentes
              </Button>
              <styled.span textStyle="xs" color="muted.foreground" className={mono}>
                {data.offset + 1} à {Math.min(data.total, data.offset + data.limit)} sur{' '}
                {data.total}
              </styled.span>
              <Button
                type="button"
                size="sm"
                className={control}
                variant="outline"
                disabled={data.offset + data.limit >= data.total}
                onClick={() =>
                  void navigate({
                    search: previous => ({ ...previous, offset: data.offset + data.limit }),
                  })
                }
              >
                Plus anciennes
              </Button>
            </styled.div>
          </Section>

          <Section
            id="rift-heatmap"
            title="Heatmaps"
            actions={
              <SegmentedControl
                aria-label="Type de heatmap"
                size="sm"
                value={heat ?? 'presence'}
                onChange={next =>
                  void navigate({ search: previous => ({ ...previous, heat: next }) })
                }
                options={HEATMAP_KINDS}
              />
            }
          >
            <QueryView query={heatmap} label="Heatmap">
              {map => (
                <styled.div
                  display="grid"
                  gap="4"
                  gridTemplateColumns={{ base: '1fr', md: 'minmax(0, 26rem) 1fr' }}
                  alignItems="start"
                >
                  <HeatmapMap
                    cells={map.map.cells}
                    gridSize={map.map.size}
                    max={map.map.max}
                    label={`Heatmap ${heat ?? 'presence'} sur ${map.games} parties`}
                  />
                  <styled.div display="grid" gap="2">
                    <styled.p textStyle="sm" className={mono}>
                      {map.map.samples} observations
                    </styled.p>
                    <Method>
                      <p>
                        Présence : une position par minute (frames Match-V5), pas une trace
                        continue. Kills et morts : position de l’événement. Carte schématique, pas
                        un visuel Riot.
                      </p>
                    </Method>
                  </styled.div>
                </styled.div>
              )}
            </QueryView>
          </Section>
        </>
      )}
    </QueryView>
  )
}
