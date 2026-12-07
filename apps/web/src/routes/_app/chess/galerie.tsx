import { css } from '@finance-os/styled-system/css'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import { chessQueries } from '@/domains/chess/api'
import { PosterPngButton } from '@/domains/chess/charts'
import { Bars, Board, LabSection } from '@/domains/chess/components'
import { ChessFrame } from '@/domains/chess/frame'
import { Section } from '@/domains/chess/use-section'
import { formatPercent } from '@/domains/chess/view-model'
import { prefetchPanelQuery } from '@/features/route-prefetch'
import { toApiUrl } from '@/lib/api'

export const Route = createFileRoute('/_app/chess/galerie')({
  staticData: { domain: 'chess' },
  loader: ({ context }) => prefetchPanelQuery(context.queryClient, chessQueries.gallery()),
  component: GalleryPage,
})

const GLORY_LABELS: Record<string, string> = {
  best: 'Référence',
  comeback: 'Remontée',
  sacrifice: 'Sacrifice',
  upset: 'Exploit',
}

function GalleryPage() {
  const gallery = useQuery(chessQueries.gallery())
  return (
    <ChessFrame heading="Galerie" provenance={gallery.data?.provenance ?? null}>
      <Section options={chessQueries.gallery()}>
        {data => (
          <>
            <LabSection
              title="Hall of Glory"
              note="Affiches déterministes en SVG ou PNG, générées sans aucune donnée privée. Le PNG est rendu dans le navigateur."
            >
              <ul
                className={css({
                  display: 'grid',
                  gridTemplateColumns: { base: '1fr', md: 'repeat(2, 1fr)' },
                  gap: '3',
                })}
              >
                {data.glory.slice(0, 12).map(entry => (
                  <li
                    key={`${entry.kind}-${entry.gameId}`}
                    className={css({
                      display: 'flex',
                      justifyContent: 'space-between',
                      gap: '3',
                      py: '2',
                      borderBottomWidth: '1px',
                      borderColor: 'border/40',
                    })}
                  >
                    <span>
                      <span
                        className={css({
                          textStyle: 'microLabel',
                          color: 'muted.foreground',
                          display: 'block',
                        })}
                      >
                        {GLORY_LABELS[entry.kind]}
                      </span>
                      <Link to="/chess/parties/$gameId" params={{ gameId: entry.gameId }}>
                        {entry.detail}
                      </Link>
                    </span>
                    <a
                      href={toApiUrl(`/chess/games/${encodeURIComponent(entry.gameId)}/poster.svg`)}
                      download={`${entry.gameId}.svg`}
                      className={css({ textStyle: 'sm', alignSelf: 'center' })}
                    >
                      SVG
                    </a>
                    <PosterPngButton gameId={entry.gameId} />
                  </li>
                ))}
              </ul>
            </LabSection>
            <LabSection
              title="Blunder Museum"
              note="Motifs déduits de la meilleure réponse du moteur. Hypothèses lisibles, pas des certitudes."
            >
              <ul
                className={css({
                  display: 'grid',
                  gridTemplateColumns: { base: '1fr', md: 'repeat(3, 1fr)' },
                  gap: '6',
                })}
              >
                {data.museum.slice(0, 9).map(piece => (
                  <li
                    key={`${piece.gameId}-${piece.ply}`}
                    className={css({ display: 'grid', gap: '2' })}
                  >
                    <Board fen={piece.fen} flipped={piece.fen.split(' ')[1] === 'b'} size={240} />
                    <span className={css({ textStyle: 'sm' })}>
                      {piece.san} au lieu de {piece.bestSan ?? 'n.d.'} (
                      {formatPercent(piece.esLoss)})
                    </span>
                    <Link
                      to="/chess/parties/$gameId"
                      params={{ gameId: piece.gameId }}
                      className={css({ textStyle: 'xs', color: 'muted.foreground' })}
                    >
                      {data.graph.nodes.find(n => n.motif === piece.motif)?.label ?? piece.motif},{' '}
                      {piece.date ?? 'n.d.'}
                    </Link>
                  </li>
                ))}
              </ul>
            </LabSection>
            <div
              className={css({
                display: 'grid',
                gridTemplateColumns: { base: '1fr', md: '1fr 1fr' },
                gap: '8',
              })}
            >
              <LabSection title="Erreurs récurrentes">
                <Bars
                  rows={[...data.graph.nodes]
                    .sort((a, b) => b.count - a.count)
                    .map(node => ({
                      label: node.label,
                      value: node.count,
                      display: String(node.count),
                    }))}
                />
              </LabSection>
              <LabSection
                title="Évolution par trimestre"
                note="Erreurs et gaffes par partie jouée."
              >
                <Bars
                  rows={data.trend.map(row => ({
                    label: row.period,
                    value: row.perGame,
                    display: row.perGame.toFixed(2),
                    hint: `n ${row.games}`,
                  }))}
                />
              </LabSection>
            </div>
          </>
        )}
      </Section>
    </ChessFrame>
  )
}
