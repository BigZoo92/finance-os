import { css } from '@finance-os/styled-system/css'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import { prefetchPanelQuery } from '@/features/route-prefetch'
import { chessQueries } from '@/domains/chess/api'
import { chip, chips, HeatBoard, LabSection, tableClass } from '@/domains/chess/components'
import { ChessFrame } from '@/domains/chess/frame'
import { validateChessSearch } from '@/domains/chess/search'
import { Section } from '@/domains/chess/use-section'
import { formatNumber } from '@/domains/chess/view-model'

export const Route = createFileRoute('/_app/chess/espace')({
  staticData: { domain: 'chess' },
  validateSearch: validateChessSearch,
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps }) => prefetchPanelQuery(context.queryClient, chessQueries.space(deps)),
  component: SpacePage,
})

const PIECES = [
  { id: undefined, label: 'Toutes' },
  { id: 'p', label: 'Pions' },
  { id: 'n', label: 'Cavaliers' },
  { id: 'b', label: 'Fous' },
  { id: 'r', label: 'Tours' },
  { id: 'q', label: 'Dames' },
  { id: 'k', label: 'Roi' },
] as const

function SpacePage() {
  const search = Route.useSearch()
  const space = useQuery(chessQueries.space(search))
  return (
    <ChessFrame heading="Espace" provenance={space.data?.provenance ?? null} filters={{ search, to: '/chess/espace' }}>
      <div className={chips} role="group" aria-label="Filtre par pièce">
        {PIECES.map(piece => {
          const next = { ...search }
          if (piece.id) next.piece = piece.id
          else delete next.piece
          const active = search.piece === piece.id
          return (
            <Link key={piece.label} to="/chess/espace" search={next} className={chip} data-status={active ? 'active' : undefined} aria-pressed={active}>
              {piece.label}
            </Link>
          )
        })}
      </div>
      <Section options={chessQueries.space(search)}>
        {data => (
          <>
            <div className={css({ display: 'grid', gridTemplateColumns: { base: '1fr', md: '20rem 1fr' }, gap: '8', py: '6' })}>
              <LabSection title="Ghost Board" note={`${data.ghost.moves} coups du joueur, orientés camp du joueur en bas.`}>
                <HeatBoard values={data.ghost.heat} label="Cases d’arrivée des coups du joueur" />
              </LabSection>
              <LabSection title="Trajectoires fréquentes">
                <ol className={css({ display: 'grid', gap: '1', textStyle: 'sm', fontFamily: 'mono' })}>
                  {data.ghost.trajectories.slice(0, 10).map(t => (
                    <li key={`${t.from}-${t.to}`}>
                      {'abcdefgh'[t.from % 8]}
                      {Math.floor(t.from / 8) + 1} vers {'abcdefgh'[t.to % 8]}
                      {Math.floor(t.to / 8) + 1} ({t.count})
                    </li>
                  ))}
                </ol>
              </LabSection>
            </div>
            <LabSection title="Atlas des pièces">
              <table className={tableClass}>
                <thead>
                  <tr>
                    <th>Pièce</th>
                    <th>Coups</th>
                    <th>Prises</th>
                    <th>Échecs</th>
                    <th>Précision</th>
                    <th>Gaffes</th>
                  </tr>
                </thead>
                <tbody>
                  {data.atlas.map(row => (
                    <tr key={row.piece}>
                      <td>{row.name}</td>
                      <td data-num="">{row.moves}</td>
                      <td data-num="">{row.captures}</td>
                      <td data-num="">{row.checks}</td>
                      <td data-num="">{formatNumber(row.accuracy)}</td>
                      <td data-num="">{row.blunders}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </LabSection>
          </>
        )}
      </Section>
    </ChessFrame>
  )
}
