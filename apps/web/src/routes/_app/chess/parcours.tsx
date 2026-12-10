import { css } from '@finance-os/styled-system/css'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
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
    <ChessFrame heading="Parcours" provenance={journey.data?.provenance ?? null}>
      <Section options={chessQueries.journey()}>
        {data => (
          <>
            <LabSection title="Jalons">
              <ol className={css({ display: 'grid', gap: '2', textStyle: 'sm' })}>
                {data.milestones.map(m => (
                  <li key={`${m.gameId}-${m.label}`}>
                    <span
                      className={css({ fontFamily: 'mono', color: 'muted.foreground', mr: '3' })}
                    >
                      {m.date ?? 'n.d.'}
                    </span>
                    <Link to="/chess/parties/$gameId" params={{ gameId: m.gameId }}>
                      {m.label}
                    </Link>
                  </li>
                ))}
              </ol>
            </LabSection>
            <LabSection
              title="Plateaux"
              note="Au moins 12 parties classées dans une bande de 50 points."
            >
              <ul className={css({ display: 'grid', gap: '1', textStyle: 'sm' })}>
                {data.plateaus.length === 0 ? <li>Aucun plateau détecté.</li> : null}
                {data.plateaus.map(p => (
                  <li key={`${p.from}-${p.to}`}>
                    {p.from} au {p.to} : {p.games} parties autour de {p.level}
                  </li>
                ))}
              </ul>
            </LabSection>
            <LabSection title="Rétrospectives mensuelles">
              <table className={tableClass}>
                <thead>
                  <tr>
                    <th>Mois</th>
                    <th>Parties</th>
                    <th>Gains</th>
                    <th>Précision</th>
                    <th>Classement</th>
                    <th>Ouverture phare</th>
                  </tr>
                </thead>
                <tbody>
                  {data.retrospectives.map(m => (
                    <tr key={m.month}>
                      <td>{m.month}</td>
                      <td data-num="">{m.games}</td>
                      <td data-num="">{m.wins}</td>
                      <td data-num="">{formatNumber(m.accuracy)}</td>
                      <td data-num="">
                        {m.ratingStart ?? 'n.d.'} puis {m.ratingEnd ?? 'n.d.'}
                      </td>
                      <td>{m.topOpening ?? 'n.d.'}</td>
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
