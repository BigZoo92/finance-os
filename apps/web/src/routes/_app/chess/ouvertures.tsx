import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { chessQueries } from '@/domains/chess/api'
import { LabSection, tableClass } from '@/domains/chess/components'
import { ChessFrame } from '@/domains/chess/frame'
import { validateChessSearch } from '@/domains/chess/search'
import { Section } from '@/domains/chess/use-section'
import { formatNumber, formatPercent } from '@/domains/chess/view-model'
import { prefetchPanelQuery } from '@/features/route-prefetch'

export const Route = createFileRoute('/_app/chess/ouvertures')({
  staticData: { domain: 'chess' },
  validateSearch: validateChessSearch,
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps }) =>
    prefetchPanelQuery(context.queryClient, chessQueries.openings(deps)),
  component: OpeningsPage,
})

function OpeningsPage() {
  const search = Route.useSearch()
  const openings = useQuery(chessQueries.openings(search))
  return (
    <ChessFrame
      heading="Ouvertures"
      provenance={openings.data?.provenance ?? null}
      filters={{ to: '/chess/ouvertures' }}
    >
      <Section options={chessQueries.openings(search)}>
        {data => (
          <LabSection title={`Répertoire complet (${data.families.length})`}>
            <table className={tableClass} data-stack="">
              <thead>
                <tr>
                  <th>Ouverture</th>
                  <th data-num="">Parties</th>
                  <th data-num="">Score</th>
                  <th data-num="">Précision</th>
                </tr>
              </thead>
              <tbody>
                {data.families.map(row => (
                  <tr key={row.name}>
                    <td data-label="Ouverture">{row.name}</td>
                    <td data-label="Parties" data-num="">
                      {row.games}
                    </td>
                    <td data-label="Score" data-num="">
                      {formatPercent(row.score)}
                    </td>
                    <td data-label="Précision" data-num="">
                      {formatNumber(row.accuracy)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </LabSection>
        )}
      </Section>
    </ChessFrame>
  )
}
