import type { ChessGameDetailDto } from '@finance-os/chess/contracts'
import { css, cx } from '@finance-os/styled-system/css'
import { useEffect, useId, useState } from 'react'
import { readPrefersReducedMotion } from '@/lib/use-prefers-reduced-motion'
import { formatBalance, frenchSan } from '../model/format'
import { balanceOutline, createReplay } from '../model/replay'
import { Board } from './board'

/** Board, material balance and transport of one game. */

const MOVE_EVERY = 330
const WIDTH = 400
const HEIGHT = 70

const board = css({
  '--dark-square': '#5465f0',
  w: 'full',
  maxW: 'min(100%, 46svh)',
  flexShrink: '0',
})
const chart = css({ w: 'full', h: '9svh', minH: '56px', overflow: 'visible' })
const transport = css({ display: 'flex', alignItems: 'center', gap: '3.5' })
const play = css({
  minH: '11',
  px: '3.5',
  bg: 'var(--pink)',
  color: '#160a07',
  fontWeight: '600',
  fontSize: '15px',
  cursor: 'pointer',
})
const scrubber = css({ flex: '1', minW: '0', minH: '11', accentColor: '#fb9cf0' })

const balanceText = (balance: number) =>
  balance === 0 ? 'matériel égal' : `matériel ${formatBalance(balance)}`

export function ReplayPlayer({
  detail,
  start,
}: {
  readonly detail: ChessGameDetailDto
  /** Half-move to stop on, null to play the whole game. */
  readonly start: number | null
}) {
  const [replay] = useState(() => createReplay(detail))
  const clipId = useId()
  const [ply, setPly] = useState(() =>
    start === null ? (readPrefersReducedMotion() ? replay.last : 0) : Math.min(start, replay.last)
  )
  const [isPlaying, setIsPlaying] = useState(() => start === null && !readPrefersReducedMotion())
  const isRunning = isPlaying && ply < replay.last

  useEffect(() => {
    if (!isRunning) return
    const timer = setInterval(() => setPly(value => Math.min(replay.last, value + 1)), MOVE_EVERY)
    return () => clearInterval(timer)
  }, [isRunning, replay])

  const move = replay.moveAt(ply)
  const balance = replay.balances[ply] ?? 0
  const outline = balanceOutline(replay.balances, WIDTH, HEIGHT)
  const head = (ply / Math.max(1, replay.last)) * WIDTH
  const moveText = move
    ? `Coup ${Math.ceil(ply / 2)}, ${frenchSan(move.san)}, ${balanceText(balance)}`
    : 'Position de départ'

  const toggle = () => {
    if (isRunning) {
      setIsPlaying(false)
      return
    }
    if (ply >= replay.last) setPly(0)
    setIsPlaying(true)
  }

  return (
    <>
      <Board
        position={replay.positionAt(ply)}
        flipped={replay.flipped}
        marks={move ? [move.from, move.to] : []}
        label={moveText}
        className={board}
      />
      <p>{moveText}</p>
      <svg
        className={cx(chart)}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        preserveAspectRatio="none"
        role="img"
        aria-label="Écart de matériel coup par coup, bronze quand tu mènes, rose quand tu es derrière"
      >
        <defs>
          <clipPath id={`${clipId}-ahead`}>
            <rect width={WIDTH} height={HEIGHT / 2} />
          </clipPath>
          <clipPath id={`${clipId}-behind`}>
            <rect y={HEIGHT / 2} width={WIDTH} height={HEIGHT / 2} />
          </clipPath>
        </defs>
        <polygon points={outline} fill="#d98a3d" clipPath={`url(#${clipId}-ahead)`} />
        <polygon points={outline} fill="#fb9cf0" clipPath={`url(#${clipId}-behind)`} />
        <line
          x1={head}
          x2={head}
          y1={0}
          y2={HEIGHT}
          stroke="#fff"
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <div className={transport}>
        <button type="button" className={play} onClick={toggle}>
          {isRunning ? 'Pause' : 'Rejouer'}
        </button>
        <input
          type="range"
          className={scrubber}
          min={0}
          max={replay.last}
          value={ply}
          aria-label="Coup"
          aria-valuetext={moveText}
          onChange={event => {
            setIsPlaying(false)
            setPly(event.target.valueAsNumber)
          }}
        />
      </div>
    </>
  )
}
