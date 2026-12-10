import { css } from '@finance-os/styled-system/css'
import { Button } from '@finance-os/ui/components'
import { useMutation, useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { chessMutations, chessQueries } from '@/domains/chess/api'
import {
  Bars,
  Board,
  EvalCurve,
  LabSection,
  Reading,
  readingsRow,
} from '@/domains/chess/components'
import { ChessFrame } from '@/domains/chess/frame'
import { MultiverseExplorer } from '@/domains/chess/multiverse-explorer'
import { COLOR_LABELS, OUTCOME_LABELS } from '@/domains/chess/search'
import { Section, useIsOwner } from '@/domains/chess/use-section'
import {
  evalSourceLabel,
  formatClock,
  formatEval,
  formatNumber,
  MOVE_CLASS_LABELS,
  MOVE_CLASS_TONE,
  playerCurve,
} from '@/domains/chess/view-model'
import { prefetchPanelQuery } from '@/features/route-prefetch'

export const Route = createFileRoute('/_app/chess/parties/$gameId')({
  staticData: { domain: 'chess' },
  loader: ({ context, params }) =>
    prefetchPanelQuery(context.queryClient, chessQueries.game(params.gameId)),
  component: GameAnalysisPage,
})

const moveList = css({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(5.5rem, 1fr))',
  gap: '1',
  maxH: '72',
  overflowY: 'auto',
  '& button': {
    textAlign: 'left',
    px: '2',
    py: '1',
    rounded: 'tile',
    textStyle: 'sm',
    fontFamily: 'mono',
    minH: '9',
  },
  '& button[aria-current=true]': { bg: 'domain.accent', color: 'domain.accentForeground' },
  '& button[data-tone=negative]': { color: 'negative' },
  '& button[data-tone=warning]': { color: 'warning' },
})

const genome = css({ display: 'flex', h: '6', gap: '1px', rounded: 'tile', overflow: 'hidden' })
const genomeTone = {
  positive: css({ flex: '1', bg: 'positive/70' }),
  neutral: css({ flex: '1', bg: 'surface.3' }),
  warning: css({ flex: '1', bg: 'warning' }),
  negative: css({ flex: '1', bg: 'negative' }),
  none: css({ flex: '1', bg: 'surface.1' }),
} as const

function GameAnalysisPage() {
  const { gameId } = Route.useParams()
  const detail = useQuery(chessQueries.game(gameId))
  const isOwner = useIsOwner()
  const [ply, setPly] = useState(0)
  const deepRequest = useMutation({
    mutationFn: () => chessMutations.requestAnalysis(gameId, 'deep'),
  })
  const total = detail.data?.moves.length ?? 0

  // Arrow keys step through the game unless a form field has focus.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return
      if (event.key === 'ArrowRight') setPly(value => Math.min(total, value + 1))
      if (event.key === 'ArrowLeft') setPly(value => Math.max(0, value - 1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [total])

  return (
    <ChessFrame heading="Analyse" provenance={detail.data?.provenance ?? null}>
      <Section options={chessQueries.game(gameId)}>
        {data => {
          const current = ply === 0 ? null : data.moves[ply - 1]
          const fen = current?.fen ?? data.initialFen
          const flipped = data.game.playerColor === 'black'
          const step = (delta: number) =>
            setPly(value => Math.max(0, Math.min(data.moves.length, value + delta)))
          return (
            <>
              <div className={readingsRow}>
                <Reading
                  label="Adversaire"
                  value={data.game.opponent}
                  hint={`${COLOR_LABELS[data.game.playerColor]}, ${data.game.date ?? 'date n.d.'}`}
                />
                <Reading
                  label="Résultat"
                  value={OUTCOME_LABELS[data.game.outcome]}
                  hint={data.game.opening}
                />
                <Reading
                  label="Précision"
                  value={formatNumber(data.game.accuracy)}
                  hint={`Moteur ${data.game.engine ?? 'aucun'}`}
                />
                <Reading
                  label="Chaos"
                  value={formatNumber(data.game.chaos, 0)}
                  hint="Indice sur 100"
                />
              </div>
              <div
                className={css({
                  display: 'grid',
                  gridTemplateColumns: { base: '1fr', lg: 'minmax(0, 24rem) 1fr' },
                  gap: '8',
                  py: '6',
                })}
              >
                <div className={css({ display: 'grid', gap: '3', alignContent: 'start' })}>
                  <Board
                    fen={fen}
                    flipped={flipped}
                    highlight={current ? [current.uci.slice(0, 2), current.uci.slice(2, 4)] : []}
                  />
                  <div className={css({ display: 'flex', gap: '2' })}>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => step(-1)}
                      aria-label="Coup précédent"
                    >
                      Préc.
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => step(1)}
                      aria-label="Coup suivant"
                    >
                      Suiv.
                    </Button>
                    <span
                      className={css({
                        textStyle: 'sm',
                        color: 'muted.foreground',
                        alignSelf: 'center',
                      })}
                      aria-live="polite"
                    >
                      {current
                        ? `${Math.ceil(current.ply / 2)}${current.color === 'white' ? '.' : '...'} ${current.san}  ${current.moveClass ? MOVE_CLASS_LABELS[current.moveClass] : ''}`
                        : 'Position initiale'}
                    </span>
                  </div>
                  <div aria-live="polite" data-eval-readout="">
                    <Reading
                      label="Évaluation"
                      value={formatEval(current?.evalAfter, data.game.playerColor)}
                      hint={evalSourceLabel(data.game.playerColor, data.game.engine)}
                    />
                  </div>
                  {current?.bestSan && current.isPlayer && current.moveClass !== 'best' ? (
                    <p className={css({ textStyle: 'sm' })}>Choix du moteur : {current.bestSan}</p>
                  ) : null}
                </div>
                <div className={css({ display: 'grid', gap: '4', alignContent: 'start' })}>
                  <EvalCurve
                    label="Espérance de gain du joueur après chaque demi-coup"
                    points={playerCurve(data.moves, data.game.playerColor)}
                    selectedPly={ply}
                    onSelect={setPly}
                    markers={data.critical
                      .filter(point => point.isPlayer && point.swing < 0)
                      .map(point => point.ply)}
                  />
                  <div className={moveList} role="group" aria-label="Coups de la partie">
                    {data.moves.map(move => (
                      <button
                        key={move.ply}
                        type="button"
                        aria-current={move.ply === ply}
                        data-tone={
                          move.isPlayer && move.moveClass
                            ? MOVE_CLASS_TONE[move.moveClass]
                            : undefined
                        }
                        onClick={() => setPly(move.ply)}
                      >
                        {move.color === 'white' ? `${Math.ceil(move.ply / 2)}. ` : ''}
                        {move.san}
                      </button>
                    ))}
                  </div>
                  <div
                    className={genome}
                    role="img"
                    aria-label="Génome de la partie : une bande par coup du joueur"
                  >
                    {data.genome.map((moveClass, index) => (
                      <span
                        key={index}
                        className={
                          genomeTone[moveClass ? (MOVE_CLASS_TONE[moveClass] ?? 'none') : 'none']
                        }
                      />
                    ))}
                  </div>
                </div>
              </div>
              <LabSection
                title="Multivers"
                note="Analyses Stockfish précalculées sur des parties terminées. Aucun moteur en direct."
              >
                <MultiverseExplorer nodes={data.multiverse} flipped={flipped} />
              </LabSection>
              <LabSection
                title="Chronoscope"
                note={
                  data.chronoscope.hasClocks
                    ? `Corrélation temps et perte ${formatNumber(data.chronoscope.timeLossCorrelation, 2)}. Pendule la plus basse ${formatClock(data.chronoscope.lowestClockMs)}.`
                    : 'Pas de pendule dans cette partie.'
                }
              >
                {data.chronoscope.hasClocks ? (
                  <Bars
                    rows={data.moves
                      .filter(move => move.isPlayer && move.spentMs !== null)
                      .slice(0, 60)
                      .map(move => ({
                        label: `${Math.ceil(move.ply / 2)}. ${move.san}`,
                        value: move.spentMs,
                        display: formatClock(move.spentMs),
                      }))}
                  />
                ) : null}
              </LabSection>
              {isOwner ? (
                <div className={css({ display: 'flex', gap: '3', alignItems: 'center' })}>
                  <Button
                    size="sm"
                    onClick={() => deepRequest.mutate()}
                    disabled={deepRequest.isPending}
                  >
                    Demander une analyse approfondie
                  </Button>
                  {deepRequest.isSuccess ? (
                    <span className={css({ textStyle: 'sm' })}>Demande en file.</span>
                  ) : null}
                  {deepRequest.isError ? (
                    <span className={css({ textStyle: 'sm', color: 'negative' })}>
                      Demande refusée.
                    </span>
                  ) : null}
                </div>
              ) : null}
            </>
          )
        }}
      </Section>
    </ChessFrame>
  )
}
