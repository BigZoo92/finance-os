import { css } from '@finance-os/styled-system/css'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import { chessQueries } from '@/domains/chess/api'
import {
  Bars,
  EvalCurve,
  LabSection,
  Reading,
  readingsRow,
  tableClass,
} from '@/domains/chess/components'
import { ChessFrame } from '@/domains/chess/frame'
import { OUTCOME_LABELS, TIME_CLASS_LABELS, validateChessSearch } from '@/domains/chess/search'
import { Section } from '@/domains/chess/use-section'
import { formatNumber, formatPercent, formatSigned } from '@/domains/chess/view-model'
import { prefetchPanelQuery } from '@/features/route-prefetch'

export const Route = createFileRoute('/_app/chess/')({
  staticData: { domain: 'chess' },
  validateSearch: validateChessSearch,
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps }) =>
    prefetchPanelQuery(context.queryClient, chessQueries.overview(deps)),
  component: ChessOverviewPage,
})

function ChessOverviewPage() {
  const search = Route.useSearch()
  const overview = useQuery(chessQueries.overview(search))
  return (
    <ChessFrame
      heading="Vue d’ensemble"
      provenance={overview.data?.provenance ?? null}
      filters={{ to: '/chess' }}
    >
      <Section options={chessQueries.overview(search)}>
        {data => (
          <>
            <div className={readingsRow}>
              <Reading
                label="Parties"
                value={data.summary.games}
                hint={`${data.summary.wins} gains, ${data.summary.draws} nulles, ${data.summary.losses} pertes`}
              />
              <Reading label="Score" value={formatPercent(data.summary.score)} />
              <Reading
                label="Précision CHESS LAB"
                value={formatNumber(data.summary.accuracy)}
                hint={`${data.summary.analysedGames} parties analysées`}
              />
              <Reading
                label="Classement"
                value={data.summary.ratingLast ?? 'n.d.'}
                hint={`${formatSigned(data.summary.ratingDelta)} sur la période`}
              />
            </div>
            <LabSection
              title="Précision par partie"
              note={`Couverture moteur ${formatPercent(data.summary.coverage)}. Moteur ${data.engine ?? 'aucun'}. Dernière partie ${data.summary.lastDate ?? 'n.d.'}.`}
            >
              <EvalCurve
                label="Précision de chaque partie dans l’ordre chronologique"
                points={data.accuracySeries.map((row, index) => ({
                  ply: index + 1,
                  value: row.accuracy / 100,
                }))}
              />
            </LabSection>
            <div
              className={css({
                display: 'grid',
                gridTemplateColumns: { base: '1fr', md: '1fr 1fr' },
                gap: '8',
              })}
            >
              <LabSection title="Par cadence">
                <Bars
                  rows={(data.comparisons.timeClass ?? []).map(row => ({
                    label: TIME_CLASS_LABELS[row.key] ?? row.key,
                    value: row.score,
                    display: formatPercent(row.score),
                    hint: `n ${row.games}`,
                  }))}
                />
              </LabSection>
              <LabSection title="Par couleur">
                <Bars
                  rows={(data.comparisons.color ?? []).map(row => ({
                    label: row.key === 'white' ? 'Blancs' : 'Noirs',
                    value: row.accuracy,
                    display: formatNumber(row.accuracy),
                    hint: `n ${row.games}`,
                  }))}
                />
              </LabSection>
            </div>
            <LabSection title="Dernières parties">
              <table className={tableClass} data-stack="">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Adversaire</th>
                    <th>Ouverture</th>
                    <th>Résultat</th>
                    <th data-num="">Précision</th>
                  </tr>
                </thead>
                <tbody>
                  {data.recent.map(game => (
                    <tr key={game.id}>
                      <td data-label="Date">{game.date ?? 'n.d.'}</td>
                      <td data-label="Adversaire">
                        <Link to="/chess/parties/$gameId" params={{ gameId: game.id }}>
                          {game.opponent}
                        </Link>
                      </td>
                      <td data-label="Ouverture">{game.opening}</td>
                      <td data-label="Résultat">{OUTCOME_LABELS[game.outcome]}</td>
                      <td data-label="Précision" data-num="">
                        {formatNumber(game.accuracy)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </LabSection>
            <ul
              className={css({
                display: 'grid',
                gap: '1',
                textStyle: 'xs',
                color: 'muted.foreground',
              })}
            >
              {data.notices.map(notice => (
                <li key={notice}>{notice}</li>
              ))}
            </ul>
          </>
        )}
      </Section>
    </ChessFrame>
  )
}
