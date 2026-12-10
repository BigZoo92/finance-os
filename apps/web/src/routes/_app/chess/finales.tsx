import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { chessQueries } from '@/domains/chess/api'
import { EmptyState, LabSection, tableClass } from '@/domains/chess/components'
import { ChessFrame } from '@/domains/chess/frame'
import { validateChessSearch } from '@/domains/chess/search'
import { Section } from '@/domains/chess/use-section'
import { formatNumber, formatPercent } from '@/domains/chess/view-model'
import { prefetchPanelQuery } from '@/features/route-prefetch'

export const Route = createFileRoute('/_app/chess/finales')({
  staticData: { domain: 'chess' },
  validateSearch: validateChessSearch,
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps }) =>
    prefetchPanelQuery(context.queryClient, chessQueries.endgames(deps)),
  component: EndgamesPage,
})

function EndgamesPage() {
  const search = Route.useSearch()
  const endgames = useQuery(chessQueries.endgames(search))
  return (
    <ChessFrame
      heading="Finales"
      provenance={endgames.data?.provenance ?? null}
      filters={{ to: '/chess/finales' }}
    >
      <Section options={chessQueries.endgames(search)}>
        {data =>
          data.families.length === 0 ? (
            <EmptyState>Aucune partie n’atteint la finale avec ces filtres.</EmptyState>
          ) : (
            <LabSection title="Familles de finales" note={data.syzygy}>
              <table className={tableClass}>
                <thead>
                  <tr>
                    <th>Famille</th>
                    <th>Parties</th>
                    <th>Précision</th>
                    <th>Entrées gagnantes</th>
                    <th>Conversion</th>
                  </tr>
                </thead>
                <tbody>
                  {data.families.map(row => (
                    <tr key={row.family}>
                      <td>{row.family}</td>
                      <td data-num="">{row.n}</td>
                      <td data-num="">{formatNumber(row.accuracy)}</td>
                      <td data-num="">{row.winningEntries}</td>
                      <td data-num="">{formatPercent(row.conversionRate)}</td>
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
