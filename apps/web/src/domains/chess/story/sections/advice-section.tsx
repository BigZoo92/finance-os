import type { ChessStoryAdvice } from '@finance-os/chess/story-contract'
import { css, cx } from '@finance-os/styled-system/css'
import { type CSSProperties, useState } from 'react'
import slabUrl from '../assets/slab.webp?url'
import type { PieceLetter } from '../model/types'
import { SceneSheet, SceneTitle } from '../parts/scene-sheet'
import { PIECE_HEIGHTS, pieceImage } from '../piece-images'
import { atHead, atLeft, caption, displayTitle, figure, strong } from '../styles'
import type { SectionProps } from '../use-story'

/** Marble tablets: the advice on the face, the figure behind it on the back. */

const PIECES = {
  'back-rank': 'k',
  'king-shield': 'q',
  'missed-mate': 'p',
  'after-loss': 'r',
  opening: 'b',
  'opening-tempo': 'n',
} as const satisfies Record<ChessStoryAdvice['id'], PieceLetter>

const tablets = css({
  position: 'absolute',
  left: { base: '0', md: 'var(--gutter)' },
  right: { base: '0', md: 'var(--gutter)' },
  bottom: { base: 'calc(var(--foot) + 2.25rem)', md: '3.75rem' },
  h: { base: '44svh', md: 'min(45svh, 27rem)' },
  px: { base: 'var(--gutter)', md: '0' },
  display: { base: 'flex', md: 'grid' },
  gridTemplateColumns: 'repeat(var(--tablets), minmax(0, 20rem))',
  justifyContent: { md: 'center' },
  gap: '3',
  perspective: '1600px',
  overflowX: { base: 'auto', md: 'visible' },
  scrollSnapType: { base: 'x mandatory', md: 'none' },
  pointerEvents: { base: 'auto', md: 'none' },
  touchAction: 'pan-x pan-y',
  '& > li': {
    flex: { base: '0 0 62vw', md: 'none' },
    scrollSnapAlign: 'center',
    transformStyle: 'preserve-3d',
    pointerEvents: 'auto',
  },
  '[data-mode=static] &': {
    position: 'static',
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(15rem, 1fr))',
    gridAutoRows: '24rem',
    w: 'full',
    h: 'auto',
    px: '0',
    overflow: 'visible',
  },
})
const tablet = css({
  position: 'relative',
  display: 'block',
  w: 'full',
  h: 'full',
  textAlign: 'left',
  cursor: 'pointer',
  transformStyle: 'preserve-3d',
  transitionProperty: 'transform',
  transitionDuration: 'signature',
  transitionTimingFunction: 'outQuart',
  '&[aria-pressed=true]': { transform: 'rotateY(180deg)' },
  '& > span': {
    position: 'absolute',
    inset: '0',
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'space-between',
    overflow: 'hidden',
    px: '4',
    py: '18px',
    backfaceVisibility: 'hidden',
  },
  _motionReduce: { transition: 'none!' },
})
const face = css({
  color: '#2a2327',
  bgColor: '#f3f0ed',
  backgroundSize: '1700px',
  '& img': {
    alignSelf: 'flex-end',
    h: 'calc(var(--piece) * min(27svh, 15rem))',
    mb: '-34px',
    mr: '-6px',
    maxW: 'none',
    filter: 'drop-shadow(-6px 8px 5px #0004)',
  },
})
const title = css({
  fontSize: 'clamp(25px, 2.25vw, 37px)',
  lineHeight: '0.96',
  letterSpacing: '-0.01em',
  textShadow: '0 1px 0 #fff, 0 -1px 0 #0003',
})
const back = css({
  bg: '#160a07',
  color: '#fff',
  transform: 'rotateY(180deg)',
  fontSize: '14px',
  lineHeight: '1.4',
  gap: '3',
})
const number = css({ fontSize: '54px', color: 'var(--pink)', mb: '2' })
const confidence = css({
  color: '#cfc6ff',
  '&[data-solid]': { color: '#f0ab62' },
})

/** The slab under a veil: its veins stay a hint behind the text. */
const SLAB: CSSProperties = {
  backgroundImage: `linear-gradient(#f3f0edc4, #f3f0edc4), url(${slabUrl})`,
}

function Tablet({ advice, index }: { readonly advice: ChessStoryAdvice; readonly index: number }) {
  const [isTurned, setIsTurned] = useState(false)
  const piece = PIECES[advice.id]
  const isSolid = advice.confidence === 'solid'
  const trust = isSolid ? 'Solide, beaucoup de parties' : 'À confirmer, peu de parties'
  return (
    <li data-tablet="">
      <button
        type="button"
        className={tablet}
        aria-label={`${advice.title}. ${advice.figure} ${advice.detail} ${trust}.`}
        aria-pressed={isTurned}
        onClick={() => setIsTurned(!isTurned)}
      >
        <span className={face} style={{ ...SLAB, backgroundPosition: `${index * -230}px 50%` }}>
          <span className={cx(displayTitle, title)}>{advice.title}</span>
          <img
            alt=""
            src={pieceImage('white', piece)}
            style={{ '--piece': PIECE_HEIGHTS[piece] } as CSSProperties}
          />
        </span>
        <span className={back} data-snapshot={isTurned ? undefined : 'skip'}>
          <span>
            <span className={cx(figure, number)}>{advice.figure}</span> {advice.detail}
          </span>
          <span className={cx(strong, confidence)} data-solid={isSolid || undefined}>
            {trust}
          </span>
        </span>
      </button>
    </li>
  )
}

export function AdviceSection({ scene, story }: SectionProps) {
  return (
    <SceneSheet scene={scene}>
      <div className={cx(caption, atLeft, atHead)}>
        <SceneTitle>Ce que le marbre conseille</SceneTitle>
      </div>
      <ul
        className={tablets}
        style={{ '--tablets': story.advice.length } as CSSProperties}
        data-controls=""
      >
        {story.advice.map((advice, index) => (
          <Tablet key={advice.id} advice={advice} index={index} />
        ))}
      </ul>
    </SceneSheet>
  )
}
