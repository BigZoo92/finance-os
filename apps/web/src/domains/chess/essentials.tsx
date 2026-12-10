/**
 * CHESS LAB essentials: the few primitives every section leads with. One key figure,
 * one calm coverage line, small samples stated instead of compared, and two charts
 * that stay readable at 1,221 games (a zoomed trend with its spread, a dot comparison).
 */
import { css } from '@finance-os/styled-system/css'
import { ChevronDownPixelIcon } from '@finance-os/ui/icons/pixel/chevron-down'
import { type ReactNode, useId, useState } from 'react'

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

/** A small colour key mark, sized for a legend line. */
export function Swatch({ color, shape = 'square' }: { color: string; shape?: 'square' | 'line' }) {
  return (
    <span
      aria-hidden="true"
      style={{
        display: 'inline-block',
        width: shape === 'line' ? 16 : 10,
        height: shape === 'line' ? 2 : 10,
        borderRadius: 2,
        background: color,
        marginRight: 6,
        verticalAlign: 'middle',
      }}
    />
  )
}

export function InsufficientSample({ n }: { n?: number }) {
  return (
    <span className={css({ textStyle: 'xs', color: 'muted.foreground' })}>
      échantillon insuffisant{n === undefined ? '' : ` (n ${n})`}
    </span>
  )
}

const coverageRow = css({
  display: 'flex',
  alignItems: 'center',
  gap: '3',
  flexWrap: 'wrap',
  textStyle: 'xs',
  color: 'muted.foreground',
})
const coverageTrack = css({
  w: '24',
  h: '1',
  bg: 'surface.2',
  rounded: 'full',
  overflow: 'hidden',
})
const coverageFill = css({
  display: 'block',
  h: 'full',
  bg: 'domain.accent',
  transformOrigin: 'left',
})

/**
 * Engine coverage as one calm line: a thin progress bar while Stockfish analyses are
 * still arriving, a single phrase once every game is analysed.
 */
export function CoverageLine({
  analysed,
  total,
  engine,
}: {
  analysed: number
  total: number
  engine: string | null
}) {
  const complete = total > 0 && analysed >= total
  const ratio = total === 0 ? 0 : Math.min(1, analysed / total)
  return (
    <p className={coverageRow}>
      {complete ? null : (
        <span
          role="progressbar"
          aria-label="Analyse moteur"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={analysed}
          className={coverageTrack}
        >
          <span className={coverageFill} style={{ transform: `scaleX(${ratio})` }} />
        </span>
      )}
      <span>
        {engine ?? 'Moteur'} :{' '}
        {complete
          ? 'toutes les parties analysées'
          : `${analysed.toLocaleString('fr-FR')} sur ${total.toLocaleString('fr-FR')} parties analysées`}
      </span>
    </p>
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

const quantile = (sorted: readonly number[], q: number) => {
  if (sorted.length === 0) return 0
  const pos = (sorted.length - 1) * q
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  return (sorted[lo] ?? 0) + ((sorted[hi] ?? 0) - (sorted[lo] ?? 0)) * (pos - lo)
}

/** Rolling mean and interquartile band over a centred window. */
export const rollingBand = (values: readonly number[], window: number) =>
  values.map((_, index) => {
    const from = Math.max(0, Math.min(values.length - window, index - Math.floor(window / 2)))
    const slice = values.slice(Math.max(0, from), Math.max(0, from) + window)
    const sorted = [...slice].sort((a, b) => a - b)
    return {
      mean: slice.reduce((s, v) => s + v, 0) / Math.max(1, slice.length),
      low: quantile(sorted, 0.25),
      high: quantile(sorted, 0.75),
    }
  })

/** Axis domain on round steps, trimmed to the 2nd and 98th percentiles. */
export const trendDomain = (values: readonly number[]) => {
  const sorted = [...values].sort((a, b) => a - b)
  const lo = quantile(sorted, 0.02)
  const hi = quantile(sorted, 0.98)
  const raw = Math.max(0.5, hi - lo) / 4
  const power = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map(m => m * power).find(s => s >= raw) ?? raw
  const min = Math.floor(lo / step) * step
  const max = Math.max(min + step, Math.ceil(hi / step) * step)
  const ticks: number[] = []
  for (let t = min; t <= max + step / 1000; t += step) ticks.push(Number(t.toFixed(6)))
  return { min, max, ticks }
}

const PAD = { left: 36, right: 70, top: 12, bottom: 22 }
const axisText = css({ fill: 'muted.foreground' })
const tooltip = css({
  position: 'absolute',
  top: '0',
  right: '0',
  textStyle: 'xs',
  fontFamily: 'mono',
  color: 'foreground',
  bg: 'surface.2',
  px: '2',
  py: '1',
  rounded: 'control',
  pointerEvents: 'none',
})

/**
 * Trend of one measure over games, readable at 1,221 points: every game a faint dot,
 * the rolling mean as the line, its interquartile band as the spread, a zoomed y axis
 * with round ticks, the latest mean labelled directly, a crosshair on hover.
 */
export function TrendChart({
  values,
  label,
  unit = '',
  digits = 1,
  height = 200,
}: {
  values: readonly number[]
  label: string
  unit?: string
  digits?: number
  height?: number
}) {
  const [hover, setHover] = useState<number | null>(null)
  const titleId = useId()
  const n = values.length
  if (n < 2) return <InsufficientSample n={n} />
  const width = 720
  const band = rollingBand(values, Math.max(5, Math.round(n / 24)))
  const { min, max, ticks } = trendDomain(values)
  const plotW = width - PAD.left - PAD.right
  const plotH = height - PAD.top - PAD.bottom
  const x = (i: number) => PAD.left + (i / (n - 1)) * plotW
  const y = (v: number) =>
    PAD.top + (1 - (Math.max(min, Math.min(max, v)) - min) / (max - min)) * plotH
  const path = (pick: (b: (typeof band)[number]) => number) =>
    band
      .map((b, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)} ${y(pick(b)).toFixed(1)}`)
      .join(' ')
  const lower = band
    .map((b, i) => `L${x(i).toFixed(1)} ${y(b.low).toFixed(1)}`)
    .reverse()
    .join(' ')
  const last = band.at(-1)?.mean ?? 0
  const fmt = (v: number) =>
    `${v.toFixed(digits)}${unit}`
  const focus =
    hover === null ? null : { i: hover, v: values[hover] ?? 0, m: band[hover]?.mean ?? 0 }
  return (
    <figure className={css({ display: 'grid', position: 'relative' })}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-labelledby={titleId}
        className={css({ w: 'full', h: 'auto', overflow: 'visible', touchAction: 'pan-y' })}
        onPointerMove={event => {
          const box = event.currentTarget.getBoundingClientRect()
          const px = ((event.clientX - box.left) / box.width) * width
          const i = Math.round(((px - PAD.left) / plotW) * (n - 1))
          setHover(Math.max(0, Math.min(n - 1, i)))
        }}
        onPointerLeave={() => setHover(null)}
      >
        <title id={titleId}>
          {`${label}. Moyenne récente ${fmt(last)} sur ${n.toLocaleString('fr-FR')} parties.`}
        </title>
        {ticks.map(t => (
          <g key={t}>
            <line
              x1={PAD.left}
              x2={width - PAD.right}
              y1={y(t)}
              y2={y(t)}
              className={css({ stroke: 'border' })}
              strokeOpacity="0.6"
            />
            <text x={PAD.left - 6} y={y(t) + 4} textAnchor="end" fontSize="11" className={axisText}>
              {String(t)}
            </text>
          </g>
        ))}
        <path
          d={`${path(b => b.high)} ${lower} Z`}
          className={css({ fill: 'domain.accent' })}
          fillOpacity="0.16"
        />
        {values.map((v, i) => (
          <circle
            key={`game-${i}`}
            cx={x(i)}
            cy={y(v)}
            r={n > 400 ? 1.2 : 2}
            className={css({ fill: 'muted.foreground' })}
            fillOpacity="0.45"
          />
        ))}
        <path
          d={path(b => b.mean)}
          fill="none"
          className={css({ stroke: 'domain.accent' })}
          strokeWidth="2"
        />
        <circle cx={x(n - 1)} cy={y(last)} r="4" className={css({ fill: 'domain.accent' })} />
        <text
          x={x(n - 1) + 8}
          y={y(last) + 4}
          fontSize="13"
          className={css({ fill: 'foreground', fontFamily: 'mono' })}
        >
          {fmt(last)}
        </text>
        <text x={PAD.left} y={height - 4} fontSize="11" className={axisText}>
          1re partie
        </text>
        <text
          x={width - PAD.right}
          y={height - 4}
          fontSize="11"
          textAnchor="end"
          className={axisText}
        >
          {`${n.toLocaleString('fr-FR')}e`}
        </text>
        {focus ? (
          <g pointerEvents="none">
            <line
              x1={x(focus.i)}
              x2={x(focus.i)}
              y1={PAD.top}
              y2={height - PAD.bottom}
              className={css({ stroke: 'foreground' })}
              strokeOpacity="0.4"
            />
            <circle cx={x(focus.i)} cy={y(focus.v)} r="4" className={css({ fill: 'foreground' })} />
          </g>
        ) : null}
      </svg>
      {focus ? (
        <figcaption className={tooltip}>
          Partie {focus.i + 1} : {fmt(focus.v)}, moyenne {fmt(focus.m)}
        </figcaption>
      ) : null}
    </figure>
  )
}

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

const forestRow = css({
  display: 'grid',
  gridTemplateColumns: { base: '1fr', md: 'minmax(0, 1.4fr) minmax(10rem, 1fr) 4rem' },
  alignItems: 'center',
  gap: { base: '1', md: '4' },
  py: '2',
  borderBottomWidth: '1px',
  borderColor: 'border/40',
  textStyle: 'sm',
  '&[data-strong=true]': { fontWeight: 'medium' },
})

/**
 * Forest plot: one row per tested question, the difference as a dot and its 95 %
 * interval as a whisker on an axis centred on zero. Only robust findings are drawn in
 * the accent; exploratory ones stay grey. Untested rows say so instead of a dot.
 */
export function ForestPlot({
  rows,
  unit = '',
}: {
  rows: readonly {
    id: string
    label: string
    detail: string
    value: number | null
    low: number | null
    high: number | null
    robust: boolean
  }[]
  unit?: string
}) {
  const reach = Math.max(
    0.5,
    ...rows.flatMap(r => [Math.abs(r.low ?? 0), Math.abs(r.high ?? 0), Math.abs(r.value ?? 0)])
  )
  const pos = (v: number) => 50 + (v / reach) * 46
  return (
    <ul className={css({ display: 'grid' })}>
      {rows.map(row => (
        <li key={row.id} className={forestRow} data-strong={row.robust}>
          <span>
            {row.label}
            <span
              className={css({
                display: 'block',
                textStyle: 'xs',
                color: 'muted.foreground',
                fontWeight: 'normal',
              })}
            >
              {row.detail}
            </span>
          </span>
          <span aria-hidden="true" className={dotTrack}>
            <span className={dotRule} />
            <span className={dotRef} style={{ left: '50%' }} />
            {row.value !== null && row.low !== null && row.high !== null ? (
              <>
                <span
                  className={dotWhisker}
                  style={{
                    left: `${pos(row.low)}%`,
                    width: `${Math.max(0.5, pos(row.high) - pos(row.low))}%`,
                    opacity: row.robust ? 0.7 : 0.35,
                  }}
                />
                <span
                  className={dotMark}
                  style={{ left: `${pos(row.value)}%`, opacity: row.robust ? 1 : 0.45 }}
                />
              </>
            ) : null}
          </span>
          <span className={dotValue}>
            {row.value === null ? (
              <InsufficientSample />
            ) : (
              `${row.value >= 0 ? '+' : ''}${row.value.toFixed(1)}${unit}`
            )}
          </span>
        </li>
      ))}
    </ul>
  )
}

const dotRow = css({
  display: 'grid',
  gridTemplateColumns: 'minmax(5rem, 8rem) 1fr minmax(4.5rem, auto)',
  alignItems: 'center',
  gap: '3',
  minH: '9',
  textStyle: 'sm',
})
const dotTrack = css({ position: 'relative', h: '6' })
const dotRule = css({ position: 'absolute', insetX: '0', top: '50%', h: 'px', bg: 'border' })
const dotRef = css({ position: 'absolute', top: '1', bottom: '1', w: 'px', bg: 'muted.foreground' })
const dotMark = css({
  position: 'absolute',
  top: '50%',
  w: '3',
  h: '3',
  rounded: 'full',
  bg: 'domain.accent',
  translate: '-50% -50%',
})
const dotWhisker = css({
  position: 'absolute',
  top: 'calc(50% - 1px)',
  h: '0.5',
  rounded: 'full',
  bg: 'domain.accent',
  opacity: 0.45,
})
const dotValue = css({ textAlign: 'right', fontFamily: 'mono', fontVariantNumeric: 'tabular-nums' })

/**
 * Dot comparison on a shared, zoomed axis: each group is a dot with its value and the
 * overall reference is a hairline. A group below MIN_SAMPLE shows no dot and says so.
 */
export function DotCompare({
  rows,
  reference,
  digits = 1,
  format,
}: {
  rows: readonly {
    label: string
    value: number | null
    n: number
    /** 95 % interval (bootstrap), drawn as a whisker around the dot. */
    interval?: { low: number; high: number } | null
  }[]
  reference?: number | null
  digits?: number
  format?: (value: number) => string
}) {
  const shown = rows.filter(r => r.value !== null && r.n >= MIN_SAMPLE)
  const values = shown.flatMap(r => [
    r.value as number,
    ...(r.interval ? [r.interval.low, r.interval.high] : []),
  ])
  if (reference != null) values.push(reference)
  const lo = values.length > 0 ? Math.min(...values) : 0
  const hi = values.length > 0 ? Math.max(...values) : 1
  const span = Math.max(1e-6, hi - lo)
  const pos = (v: number) => (values.length < 2 ? 50 : 8 + ((v - lo) / span) * 84)
  const show =
    format ??
    ((v: number) =>
      v.toFixed(digits))
  return (
    <ul className={css({ display: 'grid', gap: '1' })}>
      {rows.map(row => {
        const ok = row.value !== null && row.n >= MIN_SAMPLE
        return (
          <li key={row.label} className={dotRow}>
            <span>{row.label}</span>
            <span aria-hidden="true" className={dotTrack}>
              <span className={dotRule} />
              {reference != null ? (
                <span className={dotRef} style={{ left: `${pos(reference)}%` }} />
              ) : null}
              {ok && row.interval ? (
                <span
                  className={dotWhisker}
                  style={{
                    left: `${pos(row.interval.low)}%`,
                    width: `${Math.max(0.5, pos(row.interval.high) - pos(row.interval.low))}%`,
                  }}
                />
              ) : null}
              {ok ? (
                <span className={dotMark} style={{ left: `${pos(row.value as number)}%` }} />
              ) : null}
            </span>
            <span className={dotValue}>
              {ok ? show(row.value as number) : <InsufficientSample />}
            </span>
          </li>
        )
      })}
    </ul>
  )
}
