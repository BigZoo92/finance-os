import type { ChessStoryRepertoire } from '@finance-os/chess/story-contract'
import { css, cx } from '@finance-os/styled-system/css'
import { useRef, useState } from 'react'
import { moveSquares } from '../model/board'
import { formatPercent } from '../model/format'
import { describeFamily, describeVein, moveLine } from '../model/openings'
import type { Side } from '../model/types'
import { layoutVeins, mainVein, type Vein, veinLine, veinPosition } from '../model/veins'
import { Board } from '../parts/board'
import { SceneSheet, SceneTitle } from '../parts/scene-sheet'
import { useVeinFrame } from '../parts/use-vein-frame'
import { Veins } from '../parts/veins'
import {
  atFoot,
  atHead,
  atLeft,
  atRight,
  bodyText,
  caption,
  displayTitle,
  fadeIn,
  segments,
  smallText,
  strong,
} from '../styles'
import type { SectionProps } from '../use-story'

/** Opening repertoire: veins of marble, wide where the games go. */

const MAX_FAMILIES = 7

const page = css({
  '[data-mode=staged] &': { position: 'absolute', inset: '0', pointerEvents: 'none' },
  '[data-mode=static] &': {
    position: 'relative',
    order: '1',
    w: 'full',
    aspectRatio: { base: '4 / 5', md: '16 / 10' },
    my: { base: '-6rem', md: '-5rem' },
  },
})
const families = css({
  display: { base: 'none', md: 'flex' },
  flexWrap: 'wrap',
  gap: '1.5',
  maxW: '44vw',
  '& button': {
    display: 'flex',
    gap: '2',
    alignItems: 'center',
    minH: '9',
    px: '2.5',
    bg: '#160a07',
    color: '#fff',
    fontSize: '14px',
    fontWeight: '600',
    cursor: 'pointer',
    '&[data-above]': { bg: '#a4571a' },
    '&:hover, &[aria-pressed=true]': { bg: '#4353dc' },
  },
  '[data-mode=static] &': { display: 'flex', order: '2' },
})
const detail = css({
  top: { base: 'auto', md: 'calc(var(--story-top) + 3.75rem)' },
  bottom: { base: 'var(--foot)', md: 'auto' },
  left: { base: 'var(--gutter)', md: 'auto' },
  w: { base: 'auto', md: '19rem' },
  maxW: 'none',
  display: { base: 'flex', md: 'block' },
  alignItems: 'flex-end',
  gap: '3.5',
  '[data-mode=static] &': { order: '3' },
})
const board = css({
  '--dark-square': '#b9b2ae',
  '--mark': '#e2a05c',
  w: { base: '38vw', md: 'full' },
  maxW: { md: 'min(19rem, 38svh)' },
  flexShrink: '0',
  mb: { md: '3.5' },
})
const name = css({ fontSize: { base: '30px', md: '36px' }, lineHeight: '0.95', mb: '2' })

type Choice =
  | { readonly kind: 'vein'; readonly path: string }
  | { readonly kind: 'family'; readonly name: string }

const COLORS = [
  { side: 'white', label: 'Avec les blancs' },
  { side: 'black', label: 'Avec les noirs' },
] as const satisfies readonly { side: Side; label: string }[]

const firstColor = (white: ChessStoryRepertoire, black: ChessStoryRepertoire): Side =>
  black.tree.length > 0 || white.tree.length === 0 ? 'black' : 'white'

/** Deepest and busiest line of a family: the one worth a diagram. */
const familyVein = (veins: readonly Vein[], family: string) =>
  veins
    .filter(vein => vein.node.opening === family)
    .sort((a, b) => b.depth - a.depth || b.node.score.games - a.node.score.games)[0] ?? null

export function OpeningsSection({ scene, story }: SectionProps) {
  const { white, black } = story.openings
  const [color, setColor] = useState<Side>(() => firstColor(white, black))
  const [choice, setChoice] = useState<Choice | null>(null)
  const pageRef = useRef<HTMLDivElement>(null)
  const frame = useVeinFrame(pageRef)
  const repertoire = story.openings[color]
  const layout = layoutVeins(repertoire, frame)

  const family =
    choice?.kind === 'family'
      ? (repertoire.families.find(item => item.name === choice.name) ?? null)
      : null
  const selected = family
    ? familyVein(layout.veins, family.name)
    : ((choice?.kind === 'vein' ? layout.veins.find(vein => vein.path === choice.path) : null) ??
      mainVein(layout))
  const line = new Set(selected ? veinLine(selected) : [])
  const isLit = (vein: Vein) => (family ? vein.node.opening === family.name : line.has(vein))
  const heading = family?.name ?? (selected?.node.opening || 'Ligne libre')
  const lastMove = selected && !family ? moveSquares(selected.node.uci) : null

  return (
    <SceneSheet scene={scene}>
      <div ref={pageRef} className={page}>
        <Veins
          layout={layout}
          frame={frame}
          selected={selected}
          isLit={isLit}
          average={repertoire.score.score}
          onSelect={vein => setChoice({ kind: 'vein', path: vein.path })}
        />
      </div>
      <div className={cx(caption, atLeft, atHead)}>
        <SceneTitle>Tes ouvertures sont des veines</SceneTitle>
        <p className={cx(bodyText, fadeIn)}>
          Plus la veine est large, plus tu y passes. Bronze, tu marques plus que ta moyenne. Noire,
          moins.
        </p>
        <div className={cx(segments, fadeIn)} role="group" aria-label="Ta couleur">
          {COLORS.map(({ side, label }) => (
            <button
              key={side}
              type="button"
              aria-pressed={color === side}
              disabled={story.openings[side].tree.length === 0}
              onClick={() => {
                setColor(side)
                setChoice(null)
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div
        className={cx(caption, atLeft, atFoot, families, fadeIn)}
        role="group"
        aria-label="Familles d’ouvertures"
      >
        {repertoire.families.slice(0, MAX_FAMILIES).map(({ name: label, score }) => (
          <button
            key={label}
            type="button"
            aria-pressed={family?.name === label}
            data-above={(score.score ?? 0) > (repertoire.score.score ?? 0) || undefined}
            onClick={() => setChoice({ kind: 'family', name: label })}
          >
            {label} <span>{score.score === null ? '' : formatPercent(score.score)}</span>
          </button>
        ))}
      </div>
      <aside
        className={cx(caption, atRight, detail, fadeIn)}
        aria-label="Ligne choisie"
        aria-live="polite"
      >
        {selected && (
          <>
            <Board
              position={veinPosition(selected)}
              flipped={color === 'black'}
              marks={lastMove ? [lastMove.from, lastMove.to] : []}
              label={`Position après ${moveLine(selected)}`}
              className={board}
            />
            <div>
              <h3 className={cx(displayTitle, name)}>{heading}</h3>
              <p className={smallText}>
                {family ? (
                  describeFamily(family)
                ) : (
                  <>
                    {moveLine(selected)}
                    <br />
                    <span className={strong}>
                      {describeVein(selected, repertoire.score).figures}
                    </span>{' '}
                    {describeVein(selected, repertoire.score).verdict}
                  </>
                )}
              </p>
            </div>
          </>
        )}
      </aside>
    </SceneSheet>
  )
}
