import { css } from '@finance-os/styled-system/css'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import { chessQueries } from '@/domains/chess/api'
import { LabSection, tableClass } from '@/domains/chess/components'
import {
  CoverageLine,
  Disclosure,
  DotCompare,
  KeyFigure,
  MIN_SAMPLE,
  TrendChart,
} from '@/domains/chess/essentials'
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

const pair = css({
  display: 'grid',
  gridTemplateColumns: { base: '1fr', md: '1fr 1fr' },
  gap: '8',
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
            <div
              className={css({
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'end',
                justifyContent: 'space-between',
                gap: '4',
              })}
            >
              <KeyFigure
                label="Classement"
                value={data.summary.ratingLast ?? 'n.d.'}
                detail={
                  data.summary.games >= MIN_SAMPLE && data.summary.ratingDelta !== null
                    ? `${formatSigned(data.summary.ratingDelta)} sur la période, ${data.summary.games} parties, score ${formatPercent(data.summary.score)}`
                    : `${data.summary.games} parties, score ${formatPercent(data.summary.score)}`
                }
              />
              <CoverageLine
                analysed={data.summary.analysedGames}
                total={data.summary.games}
                engine={data.engine}
              />
            </div>
            <LabSection title="Précision par partie">
              <TrendChart
                values={data.accuracySeries.map(row => row.accuracy)}
                label="Précision CHESS LAB de chaque partie, dans l’ordre"
              />
            </LabSection>
            <div className={pair}>
              <LabSection title="Score par cadence">
                <DotCompare
                  rows={(data.comparisons.timeClass ?? []).map(row => ({
                    label: TIME_CLASS_LABELS[row.key] ?? row.key,
                    value: row.score,
                    n: row.games,
                  }))}
                  reference={data.summary.score}
                  format={value => formatPercent(value)}
                />
              </LabSection>
              <LabSection title="Précision par couleur">
                <DotCompare
                  rows={(data.comparisons.color ?? []).map(row => ({
                    label: row.key === 'white' ? 'Blancs' : 'Noirs',
                    value: row.accuracy,
                    n: row.games,
                  }))}
                  reference={data.summary.accuracy}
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
                  {data.recent.slice(0, 5).map(game => (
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
                        {game.accuracy === null ? '' : formatNumber(game.accuracy)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Link
                to="/chess/parties"
                className={css({
                  display: 'inline-flex',
                  alignItems: 'center',
                  minH: '11',
                  textStyle: 'sm',
                  textDecoration: 'underline',
                  textUnderlineOffset: '3px',
                })}
              >
                Toutes les parties
              </Link>
            </LabSection>
            {data.notices.length > 0 ? (
              <Disclosure summary="Méthode">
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
              </Disclosure>
            ) : null}
          </>
        )}
      </Section>
    </ChessFrame>
  )
}
