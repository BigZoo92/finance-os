import { css, cx } from '@finance-os/styled-system/css'
import type { CSSProperties } from 'react'
import { squareIndex, squareName } from '../model/board'
import { formatPercent, opponentLabel, pieceName, plural } from '../model/format'
import {
  describeSquare,
  MATING_PIECES,
  mateCount,
  mateExamples,
  matesByPiece,
  mateSquare,
} from '../model/mates'
import { mateReplay } from '../model/replays'
import type { MateSide } from '../model/types'
import { SceneSheet, SceneTitle } from '../parts/scene-sheet'
import { SquareGrid } from '../parts/square-grid'
import { PIECE_HEIGHTS, pieceImage } from '../piece-images'
import {
  atHead,
  atLeft,
  atRight,
  bodyText,
  caption,
  fadeIn,
  figure,
  phoneStrip,
  pill,
  segments,
  smallText,
} from '../styles'
import { type SectionProps, useStoryValue } from '../use-story'

/** Where the kings fell: one column per square, one filter per mating piece. */

const pieceFilter = css({
  display: 'flex',
  alignItems: 'flex-end',
  gap: '1',
  mt: { base: '2', md: '4' },
  '& button': {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: '5px',
    w: { base: '11', md: '46px' },
    h: { base: '58px', md: '84px' },
    pt: '1',
    pb: '5px',
    fontSize: '13px',
    fontWeight: '600',
    cursor: 'pointer',
    '& img': {
      h: { base: 'calc(var(--piece) * 30px)', md: 'calc(var(--piece) * 54px)' },
      opacity: '0.6',
      transitionProperty: 'opacity',
      transitionDuration: 'fast',
    },
    '&:hover img, &[aria-pressed=true] img': { opacity: '1' },
    '&[aria-pressed=true]': { boxShadow: 'inset 0 -3px var(--pink)' },
  },
})
const intro = css({ hideBelow: 'md', '[data-mode=static] &': { display: 'block' } })
const inspector = css({
  display: 'flex',
  flexDirection: 'column',
  justifyContent: 'flex-end',
  gap: { base: '2', md: '3' },
  top: { base: 'auto', md: 'calc(var(--story-top) + 3.75rem)' },
  bottom: { base: 'var(--foot)', md: '1.75rem' },
  left: { base: 'var(--gutter)', md: 'auto' },
  w: { base: 'auto', md: '20.5rem' },
  maxW: 'none',
})
/** Name of the square, its count above and the average below: a type specimen. */
const specimen = css({
  position: 'relative',
  display: { base: 'none', md: 'block' },
  flexShrink: '1',
  flexBasis: '17rem',
  minH: '9rem',
  borderWidth: '1.5px',
  borderStyle: 'solid',
  borderImage: 'linear-gradient(140deg, #fb9cf0, #5465f0) 1',
  containerType: 'size',
  '& > b': {
    position: 'absolute',
    inset: '0',
    display: 'grid',
    placeItems: 'center',
    fontSize: 'min(74cqh, 12.5rem)',
    lineHeight: '0.7',
    pb: '0.06em',
  },
})
const guide = css({
  position: 'absolute',
  left: '14px',
  right: '14px',
  display: 'flex',
  justifyContent: 'space-between',
  pt: '5px',
  borderTopWidth: '1px',
  borderTopStyle: 'solid',
  borderColor: '#ffffff52',
  fontSize: '13px',
  lineHeight: '1',
  fontWeight: '600',
  color: '#ffffffd9',
  '&[data-count]': { borderColor: 'var(--pink)', color: 'var(--pink)' },
})
const heatmap = css({
  display: 'grid',
  gridTemplateColumns: 'repeat(8, 1fr)',
  gap: '2px',
  w: { base: '10.6rem', md: '11.4rem' },
  flexShrink: '0',
  '[data-mode=static] &': { w: 'min(22rem, 100%)' },
})
const heat = css({
  display: 'grid',
  placeItems: 'center',
  aspectRatio: '1',
  fontSize: { base: '10px', md: '12px' },
  fontWeight: '600',
  color: '#fff',
  bg: 'color-mix(in srgb, var(--pink) calc(var(--heat) * 100%), #2b2830)',
  cursor: 'pointer',
  '&[data-hot]': { color: '#160a07' },
  '&[aria-pressed=true]': { zIndex: '1', boxShadow: '0 0 0 2px #fff' },
  _focusVisible: { zIndex: '2' },
})
const summary = css({ maxW: '34rem' })
const row = css({ display: 'flex', flexWrap: 'wrap', gap: '2' })

const SIDES = [
  { side: 'suffered', label: 'Ton roi' },
  { side: 'given', label: 'Le roi adverse' },
] as const satisfies readonly { side: MateSide; label: string }[]

export function MatesSection({ scene, story, calendar, store }: SectionProps) {
  const side = useStoryValue(store, 'mateSide')
  const square = useStoryValue(store, 'mateSquare')
  const piece = useStoryValue(store, 'matePiece')
  const exampleIndex = useStoryValue(store, 'mateExample')
  const { total, squares } = story.mates[side]
  const entry = mateSquare(story, side, square)
  const count = mateCount(entry, piece)
  const highest = Math.max(1, ...squares.map(item => mateCount(item, piece)))
  const examples = mateExamples(entry, piece)
  const example = examples[exampleIndex % Math.max(1, examples.length)]

  const pickSide = (next: MateSide) =>
    store.set({
      mateSide: next,
      mateSquare: story.mates[next].squares[0]?.square ?? square,
      mateExample: 0,
      touring: false,
    })

  return (
    <SceneSheet scene={scene}>
      <div className={cx(caption, atLeft, atHead)}>
        <SceneTitle>Là où tombe le roi</SceneTitle>
        <p className={cx(bodyText, intro, fadeIn)}>
          {side === 'suffered'
            ? `${plural(total, 'mat reçu', 'mats reçus')}. Chaque colonne compte les rois tombés sur sa case. Choisis une case, ou une pièce.`
            : `${plural(total, 'mat donné', 'mats donnés')}. Chaque colonne compte les rois adverses que tu as couchés sur sa case.`}
        </p>
        <div className={cx(segments, fadeIn)} role="group" aria-label="Quel roi">
          {SIDES.map(option => (
            <button
              key={option.side}
              type="button"
              aria-pressed={side === option.side}
              disabled={story.mates[option.side].total === 0}
              onClick={() => pickSide(option.side)}
            >
              {option.label}
            </button>
          ))}
        </div>
        <div className={cx(pieceFilter, fadeIn)} role="group" aria-label="Pièce qui donne le mat">
          {MATING_PIECES.map(kind => {
            const mates = matesByPiece(story, side, kind)
            return (
              <button
                key={kind}
                type="button"
                aria-pressed={piece === kind}
                aria-label={`${pieceName(kind)}, ${plural(mates, 'mat')}`}
                onClick={() =>
                  store.set({
                    matePiece: piece === kind ? null : kind,
                    mateExample: 0,
                    touring: false,
                  })
                }
              >
                <img
                  alt=""
                  src={pieceImage('white', kind)}
                  style={{ '--piece': PIECE_HEIGHTS[kind] } as CSSProperties}
                />
                {mates}
              </button>
            )
          })}
        </div>
      </div>

      <aside className={cx(caption, atRight, inspector, fadeIn)} aria-label="Case choisie">
        <div className={specimen}>
          <span className={guide} data-count="" style={{ top: '10%' }}>
            <span>{plural(count, 'mat')}</span>
            <span>{formatPercent(count / Math.max(1, total))}</span>
          </span>
          <b className={figure}>{square}</b>
          <span className={guide} style={{ bottom: '8%' }}>
            <span>Moyenne</span>
            <span>
              {(total / 64).toLocaleString('fr-FR', {
                minimumFractionDigits: 1,
                maximumFractionDigits: 1,
              })}
            </span>
          </span>
        </div>
        <p className={cx(smallText, phoneStrip, summary)}>
          {describeSquare(story, side, square, piece)}
        </p>
        <SquareGrid
          label="Échiquier des mats"
          start={squareIndex(square)}
          className={heatmap}
          squareClassName={heat}
          onPick={index => {
            const next = squareName(index)
            store.set({
              mateSquare: next,
              mateExample: next === square ? exampleIndex + 1 : 0,
              touring: false,
            })
          }}
          cell={index => {
            const name = squareName(index)
            const mates = mateCount(mateSquare(story, side, name), piece)
            const share = mates / highest
            return {
              label: `${name}, ${mates === 0 ? 'aucun mat' : plural(mates, 'mat')}`,
              content: mates || '',
              pressed: name === square,
              attributes: { 'data-hot': share > 0.35 || undefined },
              style: { '--heat': mates ? 0.18 + 0.82 * share : 0 } as CSSProperties,
            }
          }}
        />
        {example && (
          <div className={row}>
            <button
              type="button"
              className={pill}
              onClick={() => store.set({ replay: mateReplay(example, calendar) })}
            >
              {calendar.dayOr(example.playedAt)}, coup {example.moves},{' '}
              {opponentLabel(example.opponentRating)}
            </button>
            {examples.length > 1 && (
              <button
                type="button"
                className={pill}
                onClick={() => store.set({ mateExample: exampleIndex + 1, touring: false })}
              >
                Suivante
              </button>
            )}
          </div>
        )}
      </aside>
    </SceneSheet>
  )
}
