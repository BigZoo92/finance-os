import { css } from '@finance-os/styled-system/css'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { chessQueries } from '@/domains/chess/api'
import { Bars, LabSection, tableClass } from '@/domains/chess/components'
import { ChessFrame } from '@/domains/chess/frame'
import { GalaxyExplorer } from '@/domains/chess/galaxy-explorer'
import { SCENE } from '@/domains/chess/palette'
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

const GAP_LABELS: Record<string, string> = {
  low_score: 'Score faible',
  evaluation_drop: 'Évaluation en baisse',
  opponent_deviation: 'Déviation adverse',
}

/** Opening galaxy (2D): depth is the radius, games the size, transpositions ring in ember. */
function Galaxy({
  nodes,
}: {
  nodes: readonly {
    key: string
    depth: number
    games: number
    isTransposition: boolean
    playerScore: number | null
  }[]
}) {
  const size = 420
  const c = size / 2
  const byDepth = new Map<number, (typeof nodes)[number][]>()
  for (const node of nodes) byDepth.set(node.depth, [...(byDepth.get(node.depth) ?? []), node])
  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      className={css({ w: 'full', maxW: 'md', h: 'auto' })}
      role="img"
      aria-label="Galaxie des ouvertures : chaque point est une position, la distance au centre est la profondeur. Le tableau donne les valeurs."
    >
      <rect width={size} height={size} rx="14" fill={SCENE.obsidian} />
      {[...byDepth.entries()].flatMap(([depth, list]) =>
        list.map((node, index) => {
          const angle = (index / list.length) * Math.PI * 2 + depth * 0.4
          const r = 12 + depth * 11
          return (
            <circle
              key={node.key}
              cx={c + Math.cos(angle) * r}
              cy={c + Math.sin(angle) * r}
              r={Math.min(9, 1.5 + Math.sqrt(node.games))}
              fill={SCENE.ivory}
              fillOpacity={0.25 + (node.playerScore ?? 0.5) * 0.6}
              stroke={node.isTransposition ? SCENE.ember : 'none'}
              strokeWidth="1.2"
            />
          )
        })
      )}
    </svg>
  )
}

function OpeningsPage() {
  const search = Route.useSearch()
  const openings = useQuery(chessQueries.openings(search))
  return (
    <ChessFrame
      heading="Ouvertures"
      provenance={openings.data?.provenance ?? null}
      filters={{ search, to: '/chess/ouvertures' }}
    >
      <Section options={chessQueries.openings(search)}>
        {data => (
          <>
            <GalaxyExplorer data={data} fallback={<Galaxy nodes={data.nodes} />} />
            <div>
              <LabSection
                title="Espérance au 20e demi-coup"
                note="Moyenne de l’espérance moteur du joueur, par famille."
              >
                <Bars
                  rows={data.evaluationAtMove20.map(row => ({
                    label: row.family,
                    value: row.expectedScore,
                    display: formatPercent(row.expectedScore),
                    hint: `n ${row.n}`,
                  }))}
                />
                <p className={css({ textStyle: 'sm', color: 'muted.foreground' })}>
                  {data.nodes.filter(n => n.isTransposition).length} transpositions repérées par clé
                  de position.
                </p>
              </LabSection>
            </div>
            <LabSection title="Répertoire">
              <table className={tableClass}>
                <thead>
                  <tr>
                    <th>Ouverture</th>
                    <th>Parties</th>
                    <th>Score</th>
                    <th>Précision</th>
                  </tr>
                </thead>
                <tbody>
                  {data.families.map(row => (
                    <tr key={row.name}>
                      <td>{row.name}</td>
                      <td data-num="">{row.games}</td>
                      <td data-num="">{formatPercent(row.score)}</td>
                      <td data-num="">{formatNumber(row.accuracy)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </LabSection>
            <LabSection title="Lacunes">
              <ul className={css({ display: 'grid', gap: '2', textStyle: 'sm' })}>
                {data.gaps.slice(0, 12).map(gap => (
                  <li key={`${gap.reason}-${gap.key}`}>
                    <strong className={css({ fontWeight: 'medium' })}>
                      {GAP_LABELS[gap.reason]}
                    </strong>{' '}
                    {gap.detail}
                  </li>
                ))}
              </ul>
            </LabSection>
          </>
        )}
      </Section>
    </ChessFrame>
  )
}
