import { useQuery } from '@tanstack/react-query'
import { createFileRoute, Link, Outlet, useMatchRoute } from '@tanstack/react-router'
import { chessQueries } from '@/domains/chess/api'
import { EmptyState, LabSection, tableClass } from '@/domains/chess/components'
import { ChessFrame } from '@/domains/chess/frame'
import {
  COLOR_LABELS,
  OUTCOME_LABELS,
  TIME_CLASS_LABELS,
  validateChessSearch,
} from '@/domains/chess/search'
import { Section } from '@/domains/chess/use-section'
import { formatNumber } from '@/domains/chess/view-model'
import { prefetchPanelQuery } from '@/features/route-prefetch'

export const Route = createFileRoute('/_app/chess/parties')({
  staticData: { domain: 'chess' },
  validateSearch: validateChessSearch,
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps }) => prefetchPanelQuery(context.queryClient, chessQueries.games(deps)),
  component: GamesPage,
})

function GamesPage() {
  const matchRoute = useMatchRoute()
  const search = Route.useSearch()
  const list = useQuery(chessQueries.games(search))
  if (matchRoute({ to: '/chess/parties/$gameId', fuzzy: true })) return <Outlet />
  return (
    <ChessFrame
      heading="Parties"
      provenance={list.data?.provenance ?? null}
      filters={{ search, to: '/chess/parties' }}
    >
      <Section options={chessQueries.games(search)}>
        {data =>
          data.items.length === 0 ? (
            <EmptyState>Aucune partie pour ces filtres.</EmptyState>
          ) : (
            <LabSection title={`${data.total} parties`}>
              <table className={tableClass} data-stack="">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Adversaire</th>
                    <th>Couleur</th>
                    <th>Cadence</th>
                    <th>Ouverture</th>
                    <th>Résultat</th>
                    <th data-num="">Précision</th>
                    <th data-num="">Chaos</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map(game => (
                    <tr key={game.id}>
                      <td data-label="Date">{game.date ?? 'n.d.'}</td>
                      <td data-label="Adversaire">
                        <span>
                          <Link to="/chess/parties/$gameId" params={{ gameId: game.id }}>
                            {game.opponent}
                          </Link>
                          {game.opponentRating === null ? null : ` (${game.opponentRating})`}
                        </span>
                      </td>
                      <td data-label="Couleur">{COLOR_LABELS[game.playerColor]}</td>
                      <td data-label="Cadence">
                        {TIME_CLASS_LABELS[game.timeClass] ?? game.timeClass}
                      </td>
                      <td data-label="Ouverture">{game.opening}</td>
                      <td data-label="Résultat">{OUTCOME_LABELS[game.outcome]}</td>
                      <td data-label="Précision" data-num="">
                        {formatNumber(game.accuracy)}
                      </td>
                      <td data-label="Chaos" data-num="">
                        {formatNumber(game.chaos, 0)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </LabSection>
          )
        }
      </Section>
    </ChessFrame>
  )
}
