/**
 * CHESS LAB essentials: the few primitives every section leads with. One key figure,
 * one calm coverage line, small samples stated instead of compared, and two charts
 * that stay readable at 1,221 games (a zoomed trend with its spread, a dot comparison).
 */
import { css } from '@finance-os/styled-system/css'
import { ChevronDownPixelIcon } from '@finance-os/ui/icons/pixel/chevron-down'
import { type ReactNode } from 'react'

/** Smallest group the lab compares: below it a delta is noise and is not shown. */
export const MIN_SAMPLE = 20

const disclosure = css({
  '& > summary': {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '2',
    minH: '11',
    cursor: 'pointer',
    listStyle: 'none',
    textStyle: 'sm',
    color: 'muted.foreground',
    userSelect: 'none',
    _hover: { color: 'foreground' },
  },
  '& > summary::-webkit-details-marker': { display: 'none' },
  '& > summary svg': { transitionProperty: 'transform', transitionDuration: 'fast' },
  '&[open] > summary svg': { transform: 'rotate(180deg)' },
})

/** Drill-down: secondary detail stays one click away instead of on the page. */
export function Disclosure({ summary, children }: { summary: string; children: ReactNode }) {
  return (
    <details className={disclosure}>
      <summary>
        <ChevronDownPixelIcon size={20} />
        {summary}
      </summary>
      <div className={css({ display: 'grid', gap: '3', pt: '2' })}>{children}</div>
    </details>
  )
}

export function InsufficientSample({ n }: { n?: number }) {
  return (
    <span className={css({ textStyle: 'xs', color: 'muted.foreground' })}>
      échantillon insuffisant{n === undefined ? '' : ` (n ${n})`}
    </span>
  )
}

const figureValue = css({
  fontFamily: 'mono',
  fontVariantNumeric: 'tabular-nums',
  fontSize: { base: '5xl', md: '6xl' },
  lineHeight: '1',
  letterSpacing: '-0.03em',
  color: 'foreground',
})

/** The section's one key number: large, with a short label and an optional detail. */
export function KeyFigure({
  label,
  value,
  detail,
}: {
  label: string
  value: ReactNode
  detail?: ReactNode
}) {
  return (
    <div className={css({ display: 'grid', gap: '2', py: '4' })}>
      <span className={css({ textStyle: 'sm', color: 'muted.foreground' })}>{label}</span>
      <span className={figureValue}>{value}</span>
      {detail === undefined ? null : (
        <span className={css({ textStyle: 'sm', color: 'muted.foreground' })}>{detail}</span>
      )}
    </div>
  )
}

const axisText = css({ fill: 'muted.foreground' })

/**
 * Time spent per move as one column each (a game fits in one line instead of 40 bars):
 * a seconds axis with round ticks, the three longest thinks named, the current move in
 * brass. Clicking a column jumps to the move; the move list stays the keyboard path.
 */
export function MoveTimes({
  moves,
  selectedPly,
  onSelect,
}: {
  moves: readonly { ply: number; san: string; spentMs: number | null }[]
  selectedPly: number
  onSelect: (ply: number) => void
}) {
  const width = 720
  const height = 150
  const pad = { left: 36, right: 8, top: 18, bottom: 8 }
  const seconds = moves.map(m => (m.spentMs ?? 0) / 1000)
  const top = Math.max(1, ...seconds)
  const raw = top / 3
  const power = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map(m => m * power).find(s => s >= raw) ?? raw
  const max = Math.ceil(top / step) * step
  const ticks = Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step)
  const slot = (width - pad.left - pad.right) / Math.max(1, moves.length)
  const y = (s: number) => pad.top + (1 - s / max) * (height - pad.top - pad.bottom)
  const longest = new Set(
    [...moves]
      .sort((a, b) => (b.spentMs ?? 0) - (a.spentMs ?? 0))
      .slice(0, 3)
      .map(m => m.ply)
  )
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={`Temps par coup du joueur, ${moves.length} coups, le plus long ${top.toFixed(1)} secondes.`}
      className={css({ w: 'full', h: 'auto', overflow: 'visible' })}
    >
      {ticks.map(t => (
        <g key={t}>
          <line
            x1={pad.left}
            x2={width - pad.right}
            y1={y(t)}
            y2={y(t)}
            className={css({ stroke: 'border' })}
            strokeOpacity="0.6"
          />
          <text x={pad.left - 6} y={y(t) + 4} textAnchor="end" fontSize="11" className={axisText}>
            {`${String(t)} s`}
          </text>
        </g>
      ))}
      {moves.map((move, index) => {
        const s = (move.spentMs ?? 0) / 1000
        const x = pad.left + index * slot
        const active = move.ply === selectedPly
        return (
          <g key={move.ply} onClick={() => onSelect(move.ply)} style={{ cursor: 'pointer' }}>
            <rect
              x={x}
              y={pad.top}
              width={slot}
              height={height - pad.top - pad.bottom}
              fill="transparent"
            />
            <rect
              x={x + slot * 0.15}
              y={y(s)}
              width={Math.max(1, slot * 0.7)}
              height={Math.max(1, y(0) - y(s))}
              rx="1.5"
              className={css({ fill: active ? 'domain.accent' : 'muted.foreground' })}
              fillOpacity={active ? 1 : 0.55}
            />
            {longest.has(move.ply) ? (
              <text
                x={x + slot / 2}
                y={y(s) - 5}
                textAnchor="middle"
                fontSize="11"
                className={css({ fill: 'foreground', fontFamily: 'mono' })}
              >
                {move.san}
              </text>
            ) : null}
            <title>{`${Math.ceil(move.ply / 2)}. ${move.san} : ${s.toFixed(1)} s`}</title>
          </g>
        )
      })}
    </svg>
  )
}
