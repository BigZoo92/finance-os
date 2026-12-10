import type { ChessGameDetailDto } from '@finance-os/chess/contracts'
/**
 * C-12 Multiverse: precomputed Stockfish deep-pass continuations at the critical
 * positions of a completed game (no live engine, no position input). Practice
 * mode keeps the boards face down and the evaluations hidden until a move is
 * chosen; the list below is the 2D and keyboard alternative.
 */
import { css } from '@finance-os/styled-system/css'
import { Button } from '@finance-os/ui/components'
import { useMemo, useState } from 'react'
import { Bars, Board, chip, chips } from './components'
import { LazyMultiverse } from './scenes/loaders'
import { multiverseLayout, practiceChoices } from './scenes/models'
import { ChessStage } from './scenes/stage'
import { formatPercent, formatSigned } from './view-model'

type Node = ChessGameDetailDto['multiverse'][number]

const small = css({ textStyle: 'xs', color: 'muted.foreground' })
const notice = css({ textStyle: 'sm', fontWeight: 'medium', color: 'foreground' })

export function MultiverseExplorer({
  nodes,
  flipped,
}: {
  nodes: readonly Node[]
  flipped: boolean
}) {
  const [index, setIndex] = useState(0)
  const [practice, setPractice] = useState(true)
  const [picks, setPicks] = useState<Record<number, string>>({})
  const [shown, setShown] = useState<Record<number, boolean>>({})
  const [selectedRank, setSelectedRank] = useState<number | null>(1)
  const node = nodes[index] ?? nodes[0]
  const branches = useMemo(() => (node ? multiverseLayout(node.branches) : []), [node])
  if (!node) return <p className={small}>Aucun moment critique analysé en profondeur.</p>
  const revealed = !practice || Boolean(shown[node.ply])
  const pick = picks[node.ply]
  const picked = branches.find(b => b.firstSan === pick) ?? null
  const choose = (san: string) => {
    setPicks(value => ({ ...value, [node.ply]: san }))
    setShown(value => ({ ...value, [node.ply]: true }))
    setSelectedRank(branches.find(b => b.firstSan === san)?.rank ?? null)
  }

  const list = (
    <div
      className={css({
        display: 'grid',
        gridTemplateColumns: { base: '1fr', md: '14rem 1fr' },
        gap: '4',
      })}
    >
      <Board fen={node.fen} flipped={flipped} size={224} />
      {revealed ? (
        <Bars
          rows={branches.map(b => ({
            label: `${b.rank}. ${b.line.slice(0, 4).join(' ')}`,
            value: b.expectedScore,
            display: `${formatPercent(b.expectedScore)} (${formatSigned(b.delta * 100, 0)})`,
            ...(b.isPlayed ? { hint: 'joué' } : {}),
          }))}
        />
      ) : (
        <p className={small}>
          Planches retournées : choisissez un coup pour voir les continuations.
        </p>
      )}
    </div>
  )

  return (
    <div className={css({ display: 'grid', gap: '4' })}>
      <p className={notice}>Continuations moteur, pas une prédiction humaine.</p>
      <div role="group" aria-label="Moments critiques" className={chips}>
        {nodes.map((item, i) => (
          <button
            key={item.ply}
            type="button"
            className={chip}
            data-status={i === index ? 'active' : undefined}
            aria-pressed={i === index}
            onClick={() => setIndex(i)}
          >
            Coup {Math.ceil(item.ply / 2)}
          </button>
        ))}
      </div>
      <label
        className={css({
          display: 'inline-flex',
          gap: '2',
          alignItems: 'center',
          textStyle: 'sm',
          minH: '11',
        })}
      >
        <input
          type="checkbox"
          checked={practice}
          onChange={event => setPractice(event.target.checked)}
          className={css({ w: '5', h: '5', accentColor: 'domain.accent' })}
        />
        Mode entraînement : le meilleur coup reste caché
      </label>
      <ChessStage
        Scene={LazyMultiverse}
        props={{
          rootFen: node.fen,
          flipped,
          branches,
          revealed,
          selectedRank,
          onSelect: setSelectedRank,
        }}
        fallback={list}
        label="Multivers en relief"
        height={420}
      />
      {practice && !revealed ? (
        <div role="group" aria-label="Votre coup" className={css({ display: 'grid', gap: '2' })}>
          <span className={small}>
            Quel coup jouez-vous ? Ordre alphabétique, sans indice de rang.
          </span>
          <div className={chips}>
            {practiceChoices(node.branches).map(san => (
              <button key={san} type="button" className={chip} onClick={() => choose(san)}>
                {san}
              </button>
            ))}
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setShown(value => ({ ...value, [node.ply]: true }))}
            >
              Révéler sans choisir
            </Button>
          </div>
        </div>
      ) : (
        <div aria-live="polite" className={css({ display: 'grid', gap: '2' })}>
          {picked ? (
            <p className={css({ textStyle: 'sm' })}>
              Votre choix {picked.firstSan} :{' '}
              {picked.rank === 1
                ? 'premier choix du moteur'
                : `écart ${formatSigned(picked.delta * 100, 0)} points d’espérance`}
              .
            </p>
          ) : null}
          <ul className={css({ display: 'grid', gap: '1' })} aria-label="Continuations">
            {branches.map(b => (
              <li key={b.rank}>
                <button
                  type="button"
                  aria-pressed={b.rank === selectedRank}
                  onClick={() => setSelectedRank(b.rank)}
                  className={css({
                    w: 'full',
                    textAlign: 'left',
                    minH: '11',
                    px: '3',
                    rounded: 'control',
                    textStyle: 'sm',
                    fontFamily: 'mono',
                    _hover: { bg: 'surface.2' },
                    '&[aria-pressed=true]': { bg: 'domain.accentMuted' },
                  })}
                >
                  {b.rank}. {b.line.slice(0, 6).join(' ')} {formatPercent(b.expectedScore)} (
                  {formatSigned(b.delta * 100, 0)}){b.isPlayed ? ', joué' : ''}
                </button>
              </li>
            ))}
          </ul>
          <span className={small}>
            Joué dans la partie : {node.playedSan}, espérance après le coup{' '}
            {formatPercent(node.playedExpectedScore)}.
          </span>
        </div>
      )}
    </div>
  )
}
