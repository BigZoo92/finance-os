import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { chessQueries } from '@/domains/chess/api'
import { LabSection, tableClass } from '@/domains/chess/components'
import { ChessFrame } from '@/domains/chess/frame'
import { Section } from '@/domains/chess/use-section'
import { formatNumber } from '@/domains/chess/view-model'
import { prefetchPanelQuery } from '@/features/route-prefetch'

export const Route = createFileRoute('/_app/chess/parcours')({
  staticData: { domain: 'chess' },
  loader: ({ context }) => prefetchPanelQuery(context.queryClient, chessQueries.journey()),
  component: JourneyPage,
})

function JourneyPage() {
  const journey = useQuery(chessQueries.journey())
  return (
    <ChessFrame heading="Mois par mois" provenance={journey.data?.provenance ?? null}>
      <Section options={chessQueries.journey()}>
        {data => (
          <LabSection title="Rétrospectives mensuelles">
            <table className={tableClass} data-stack="">
              <thead>
                <tr>
                  <th>Mois</th>
                  <th data-num="">Parties</th>
                  <th data-num="">Gains</th>
                  <th data-num="">Précision</th>
                  <th data-num="">Classement</th>
                  <th>Ouverture phare</th>
                </tr>
              </thead>
              <tbody>
                {data.retrospectives.map(m => (
                  <tr key={m.month}>
                    <td data-label="Mois">{m.month}</td>
                    <td data-label="Parties" data-num="">
                      {m.games}
                    </td>
                    <td data-label="Gains" data-num="">
                      {m.wins}
                    </td>
                    <td data-label="Précision" data-num="">
                      {formatNumber(m.accuracy)}
                    </td>
                    <td
                      data-label="Classement"
                      data-num=""
                    >{`${m.ratingStart ?? 'n.d.'} puis ${m.ratingEnd ?? 'n.d.'}`}</td>
                    <td data-label="Ouverture phare">{m.topOpening ?? 'n.d.'}</td>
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
