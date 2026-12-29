import type { ChessStoryGame } from '@finance-os/chess/story-contract'
import { css } from '@finance-os/styled-system/css'
import type { PointerEvent } from 'react'
import { clamp } from '@/domains/shared/story/easing'

/** Elo along a session. The slider lies on the curve: point, drag or use the arrows. */

const WIDTH = 600
const HEIGHT = 100

const frame = css({ position: 'relative', w: 'full', h: 'full' })
const drawing = css({ position: 'absolute', inset: '0', w: 'full', h: 'full', overflow: 'visible' })
const dot = css({
  position: 'absolute',
  w: 'var(--size)',
  h: 'var(--size)',
  m: 'calc(var(--size) / -2)',
  borderRadius: 'full',
})
const ring = css({
  position: 'absolute',
  boxSize: '18px',
  m: '-9px',
  borderRadius: 'full',
  borderWidth: '2.5px',
  borderStyle: 'solid',
  borderColor: '#fff',
})
const slider = css({
  position: 'absolute',
  inset: '-12px -8px',
  w: 'calc(100% + 16px)',
  h: 'calc(100% + 24px)',
  minH: '11',
  appearance: 'none',
  bg: 'transparent',
  cursor: 'crosshair',
  touchAction: 'pan-y',
  '&::-webkit-slider-thumb': { appearance: 'none', w: '4', h: 'full', bg: 'transparent' },
  '&::-moz-range-thumb': { w: '4', h: 'full', bg: 'transparent', border: 'none' },
})
const bounds = css({
  position: 'absolute',
  top: 'calc(100% + 6px)',
  left: '0',
  right: '0',
  display: 'flex',
  justifyContent: 'space-between',
  fontSize: '14px',
  fontWeight: '600',
  whiteSpace: 'nowrap',
})

export function Sparkline({
  games,
  current,
  describe,
  onPick,
  onOpen,
}: {
  readonly games: readonly ChessStoryGame[]
  readonly current: number
  readonly describe: (index: number) => string
  readonly onPick: (index: number | null) => void
  readonly onOpen: (index: number) => void
}) {
  const known = games.flatMap(({ rating }) => (rating === null ? [] : [rating]))
  const low = Math.min(...known)
  const range = Math.max(1, Math.max(...known) - low)
  const last = Math.max(1, games.length - 1)
  const points = games.map(({ rating, outcome, gameId }, index) => ({
    gameId,
    outcome,
    x: (index / last) * 100,
    y: rating === null ? null : (1 - (rating - low) / range) * 100,
  }))
  const line = points
    .filter(point => point.y !== null)
    .map(({ x, y }) => `${(x / 100) * WIDTH},${((y ?? 0) / 100) * HEIGHT}`)
    .join(' ')
  const marked = points[current]
  const indexAt = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    return clamp(Math.round(((event.clientX - box.left) / box.width) * last), 0, last)
  }
  return (
    <div className={frame}>
      <svg
        className={drawing}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <polyline
          points={line}
          fill="none"
          stroke="#fb9cf0"
          strokeWidth="2.5"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {points.map(({ gameId, outcome, x, y }) =>
        y === null ? null : (
          <i
            key={gameId}
            className={dot}
            style={{
              left: `${x}%`,
              top: `${y}%`,
              backgroundColor: outcome === 'win' ? '#fff' : '#fb9cf0',
              ['--size' as string]: outcome === 'win' ? '8px' : '5px',
            }}
          />
        )
      )}
      {marked && marked.y !== null && (
        <i className={ring} style={{ left: `${marked.x}%`, top: `${marked.y}%` }} />
      )}
      {known.length > 0 && (
        <span className={bounds} aria-hidden="true">
          <span>{known[0]}</span>
          <span>{known.at(-1)} Elo</span>
        </span>
      )}
      <input
        type="range"
        className={slider}
        min={0}
        max={games.length - 1}
        value={current}
        aria-label="Parties de la session"
        aria-valuetext={describe(current)}
        onChange={event => onPick(event.target.valueAsNumber)}
        onPointerMove={event => {
          if (event.pointerType === 'mouse') onPick(indexAt(event))
        }}
        onPointerLeave={() => onPick(null)}
        onPointerUp={event => {
          if (event.pointerType === 'mouse') onOpen(indexAt(event))
        }}
        onKeyDown={event => {
          if (event.key === 'Enter') onOpen(current)
        }}
      />
    </div>
  )
}
