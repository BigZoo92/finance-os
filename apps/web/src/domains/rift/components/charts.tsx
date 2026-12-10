/**
 * Small SVG charts for RIFT//OS. One y axis, solid hairline grid, thin marks, direct labels on
 * the value that matters (the end, the extreme), native tooltips through <title>, a legend for
 * two or more series. Colours come from tokens: domain accent for the subject, positive and
 * negative for outcomes, muted for context. Text wears text tokens, never the series colour.
 * Nothing animates on first paint.
 */
import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { token } from '@finance-os/styled-system/tokens'
import { useEffect, useRef, useState } from 'react'
import { fmtInt, fmtSigned } from '../format'
import { extent, linePath, scaleLinear, toMapPoint } from '../view-models'

/**
 * Width of the chart's container, so the SVG draws at 1:1 and axis text stays 11px from a phone
 * to a wide desktop. The height is fixed, so the measurement never shifts the layout.
 */
export function useChartWidth(initial = 640) {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(initial)
  useEffect(() => {
    const element = ref.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(entries => {
      const next = Math.round(entries[0]?.contentRect.width ?? 0)
      if (next > 0) setWidth(next)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return [ref, width] as const
}

const svgBlock = css({ display: 'block', w: 'full', h: 'auto', overflow: 'visible' })
const AXIS_TEXT = { fontSize: '11', fontFamily: 'var(--fonts-mono)' } as const

/** Round tick step for a span (1, 2 or 5 times a power of ten). */
const niceStep = (span: number, count = 4) => {
  const raw = Math.max(1e-9, span / count)
  const power = 10 ** Math.floor(Math.log10(raw))
  const unit = raw / power
  return (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10) * power
}
const ticksFor = ([min, max]: [number, number], count = 4) => {
  const step = niceStep(max - min, count)
  const ticks: number[] = []
  for (let value = Math.ceil(min / step) * step; value <= max + 1e-9; value += step)
    ticks.push(Math.round(value / step) * step)
  return ticks
}

/** A single series: the line, a baseline when asked, an end dot. The caller names it. */
export function Sparkline({
  values,
  label,
  width = 240,
  height = 48,
  zeroLine = false,
}: {
  values: readonly (number | null)[]
  label: string
  width?: number
  height?: number
  zeroLine?: boolean
}) {
  const finite = values.filter((value): value is number => value !== null && Number.isFinite(value))
  const domain = extent(zeroLine ? [...finite, 0] : finite)
  const inset = 4
  const y = scaleLinear(domain, [height - inset, inset])
  const lastIndex = values.length - 1
  const last = values[lastIndex]
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className={svgBlock} role="img" aria-label={label}>
      <title>{label}</title>
      {zeroLine ? (
        <line
          x1="0"
          x2={width}
          y1={y(0)}
          y2={y(0)}
          stroke={token('colors.border')}
          strokeWidth="1"
        />
      ) : null}
      <path
        d={linePath(values, width - inset, height, domain, inset)}
        fill="none"
        stroke={token('colors.domain.accent')}
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {last !== null && last !== undefined && Number.isFinite(last) ? (
        <circle
          cx={width - inset}
          cy={y(last)}
          r="3.5"
          fill={token('colors.domain.accent')}
          stroke={token('colors.surface.1')}
          strokeWidth="2"
        />
      ) : null}
    </svg>
  )
}

export type Band = {
  minute: number
  p10: number
  p25: number
  p50: number
  p75: number
  p90: number
}

/**
 * Twin Universe currents: quantile bands of comparable games after minute t, the median as a
 * line, the target game's observed path as a dashed line, both labelled at their end.
 */
export function BandChart({
  bands,
  actual,
  label,
  height = 240,
}: {
  bands: readonly Band[]
  actual: readonly { minute: number; value: number }[]
  label: string
  height?: number
}) {
  const [ref, width] = useChartWidth()
  if (bands.length < 2) return null
  const pad = { left: 52, right: 92, top: 12, bottom: 24 }
  const minutes = bands.map(band => band.minute)
  const x = scaleLinear([Math.min(...minutes), Math.max(...minutes)], [pad.left, width - pad.right])
  const [yMin, yMax] = extent([
    ...bands.flatMap(band => [band.p10, band.p90]),
    ...actual.map(point => point.value),
    0,
  ])
  const y = scaleLinear([yMin, yMax], [height - pad.bottom, pad.top])
  const area = (low: keyof Band, high: keyof Band) =>
    `${bands.map((band, index) => `${index === 0 ? 'M' : 'L'}${x(band.minute)},${y(band[high])}`).join('')}${[
      ...bands,
    ]
      .reverse()
      .map(band => `L${x(band.minute)},${y(band[low])}`)
      .join('')}Z`
  const accent = token('colors.domain.accent')
  const muted = token('colors.muted.foreground')
  const lastBand = bands[bands.length - 1] as Band
  const lastActual = actual[actual.length - 1]
  const minuteTicks = minutes.filter(minute => minute % 5 === 0)
  return (
    <figure className={css({ display: 'grid', gap: '2' })}>
      <div ref={ref}>
        <svg viewBox={`0 0 ${width} ${height}`} className={svgBlock} role="img" aria-label={label}>
          <title>{label}</title>
          {ticksFor([yMin, yMax]).map(tick => (
            <g key={tick}>
              <line
                x1={pad.left}
                x2={width - pad.right}
                y1={y(tick)}
                y2={y(tick)}
                stroke={token('colors.border')}
                strokeOpacity={tick === 0 ? 1 : 0.45}
                strokeWidth="1"
              />
              <text x={pad.left - 6} y={y(tick) + 4} textAnchor="end" fill={muted} {...AXIS_TEXT}>
                {fmtSigned(tick)}
              </text>
            </g>
          ))}
          <path d={area('p10', 'p90')} fill={accent} fillOpacity="0.1" />
          <path d={area('p25', 'p75')} fill={accent} fillOpacity="0.2" />
          <path
            d={bands
              .map((band, index) => `${index === 0 ? 'M' : 'L'}${x(band.minute)},${y(band.p50)}`)
              .join('')}
            fill="none"
            stroke={accent}
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <text x={x(lastBand.minute) + 8} y={y(lastBand.p50) + 4} fill={muted} fontSize="11">
            Médiane {fmtSigned(lastBand.p50)}
          </text>
          {actual.length > 1 && lastActual ? (
            <>
              <path
                d={actual
                  .map(
                    (point, index) =>
                      `${index === 0 ? 'M' : 'L'}${x(point.minute)},${y(point.value)}`
                  )
                  .join('')}
                fill="none"
                stroke={token('colors.foreground')}
                strokeWidth="2"
                strokeDasharray="5 4"
              />
              <circle
                cx={x(lastActual.minute)}
                cy={y(lastActual.value)}
                r="4"
                fill={token('colors.foreground')}
                stroke={token('colors.surface.1')}
                strokeWidth="2"
              />
              <text
                x={x(lastActual.minute) + 8}
                y={y(lastActual.value) + (lastActual.value >= lastBand.p50 ? -6 : 14)}
                fill={token('colors.foreground')}
                fontSize="11"
              >
                Vous {fmtSigned(lastActual.value)}
              </text>
            </>
          ) : null}
          {minuteTicks.map(minute => (
            <text
              key={minute}
              x={x(minute)}
              y={height - 6}
              textAnchor="middle"
              fill={muted}
              {...AXIS_TEXT}
            >
              {minute} min
            </text>
          ))}
        </svg>
      </div>
      <figcaption
        className={css({
          display: 'flex',
          flexWrap: 'wrap',
          gap: '4',
          textStyle: 'xs',
          color: 'muted.foreground',
        })}
      >
        <LegendSwatch kind="band" label="Jumeaux, 10e à 90e percentile" />
        <LegendSwatch kind="line" label="Médiane des jumeaux" />
        <LegendSwatch kind="dashed" tone="foreground" label="Votre partie" />
      </figcaption>
    </figure>
  )
}

const SWATCH_TONE = {
  accent: 'colors.domain.accent',
  positive: 'colors.positive',
  negative: 'colors.negative',
  foreground: 'colors.foreground',
  muted: 'colors.muted.foreground',
} as const

export function LegendSwatch({
  kind,
  label,
  tone = kind === 'dashed' ? 'foreground' : 'accent',
}: {
  kind: 'band' | 'line' | 'dashed' | 'dot'
  label: string
  tone?: keyof typeof SWATCH_TONE
}) {
  const color = token(SWATCH_TONE[tone])
  return (
    <styled.span display="inline-flex" alignItems="center" gap="1.5" minH="6">
      <svg width="22" height="12" aria-hidden="true">
        {kind === 'band' ? (
          <rect y="1" width="22" height="10" fill={color} fillOpacity="0.2" />
        ) : null}
        {kind === 'line' ? (
          <line
            x1="1"
            x2="21"
            y1="6"
            y2="6"
            stroke={color}
            strokeWidth="2.5"
            strokeLinecap="round"
          />
        ) : null}
        {kind === 'dashed' ? (
          <line x1="1" x2="21" y1="6" y2="6" stroke={color} strokeWidth="2" strokeDasharray="4 3" />
        ) : null}
        {kind === 'dot' ? <circle cx="11" cy="6" r="5" fill={color} /> : null}
      </svg>
      {label}
    </styled.span>
  )
}

/** A schematic Summoner's Rift: base corners, three lanes, the river. Not Riot artwork. */
export function RiftMapBackdrop({ size }: { size: number }) {
  const lane = token('colors.border')
  const blue = toMapPoint(560, 580, size)
  const red = toMapPoint(14300, 14380, size)
  const topCorner = toMapPoint(1500, 13400, size)
  const botCorner = toMapPoint(13450, 1550, size)
  const riverA = toMapPoint(2500, 12500, size)
  const riverB = toMapPoint(12500, 2500, size)
  return (
    <g aria-hidden="true">
      <rect width={size} height={size} fill={token('colors.surface.1')} />
      <path
        d={`M${riverA.x},${riverA.y}L${riverB.x},${riverB.y}`}
        stroke={token('colors.domain.accent')}
        strokeOpacity="0.12"
        strokeWidth={size * 0.06}
        strokeLinecap="round"
      />
      <path
        d={`M${blue.x},${blue.y}L${topCorner.x},${topCorner.y}L${red.x},${red.y}`}
        fill="none"
        stroke={lane}
        strokeWidth="1.5"
      />
      <path
        d={`M${blue.x},${blue.y}L${botCorner.x},${botCorner.y}L${red.x},${red.y}`}
        fill="none"
        stroke={lane}
        strokeWidth="1.5"
      />
      <path
        d={`M${blue.x},${blue.y}L${red.x},${red.y}`}
        fill="none"
        stroke={lane}
        strokeWidth="1.5"
      />
      <circle
        cx={blue.x}
        cy={blue.y}
        r={size * 0.035}
        fill={token('colors.chart.2')}
        fillOpacity="0.35"
      />
      <circle
        cx={red.x}
        cy={red.y}
        r={size * 0.035}
        fill={token('colors.chart.6')}
        fillOpacity="0.35"
      />
    </g>
  )
}

/** Heatmap on the schematic map: sequential single-hue opacity, counts in tooltips. */
export function HeatmapMap({
  cells,
  gridSize,
  max,
  label,
  size = 320,
}: {
  cells: readonly number[]
  gridSize: number
  max: number
  label: string
  size?: number
}) {
  const cell = size / gridSize
  return (
    <svg viewBox={`0 0 ${size} ${size}`} className={svgBlock} role="img" aria-label={label}>
      <title>{label}</title>
      <RiftMapBackdrop size={size} />
      {cells.map((count, index) => {
        if (count === 0 || max === 0) return null
        const column = index % gridSize
        const row = Math.floor(index / gridSize)
        return (
          <rect
            key={index}
            x={column * cell}
            y={size - (row + 1) * cell}
            width={cell - 0.5}
            height={cell - 0.5}
            fill={token('colors.domain.accent')}
            fillOpacity={0.15 + 0.75 * (count / max)}
          >
            <title>{`${fmtInt(count)} observations`}</title>
          </rect>
        )
      })}
    </svg>
  )
}

/**
 * Team gold difference per minute: columns around zero (blue team ahead above, red team ahead
 * below), a minute axis every 5 minutes, a signed gold axis, the extreme labelled directly.
 */
export function DivergingColumns({
  values,
  label,
  height = 200,
}: {
  values: readonly number[]
  label: string
  height?: number
}) {
  const [ref, width] = useChartWidth()
  const pad = { left: 52, right: 8, top: 18, bottom: 36 }
  const [min, max] = extent([...values, 0])
  const bound = Math.max(Math.abs(min), Math.abs(max)) || 1
  const y = scaleLinear([-bound, bound], [height - pad.bottom, pad.top])
  const plotW = width - pad.left - pad.right
  const step = plotW / Math.max(1, values.length)
  const barW = Math.min(24, Math.max(1, step - 2))
  const muted = token('colors.muted.foreground')
  let extremeIndex = 0
  values.forEach((value, index) => {
    if (Math.abs(value) > Math.abs(values[extremeIndex] ?? 0)) extremeIndex = index
  })
  const extreme = values[extremeIndex] ?? 0
  const tickStep = niceStep(bound, 2)
  const goldTicks = [-tickStep * 2, -tickStep, 0, tickStep, tickStep * 2].filter(
    tick => Math.abs(tick) <= bound
  )
  return (
    <div ref={ref}>
      <svg viewBox={`0 0 ${width} ${height}`} className={svgBlock} role="img" aria-label={label}>
        <title>{label}</title>
        {goldTicks.map(tick => (
          <g key={tick}>
            <line
              x1={pad.left}
              x2={width - pad.right}
              y1={y(tick)}
              y2={y(tick)}
              stroke={token('colors.border')}
              strokeOpacity={tick === 0 ? 1 : 0.4}
            />
            <text x={pad.left - 6} y={y(tick) + 4} textAnchor="end" fill={muted} {...AXIS_TEXT}>
              {fmtSigned(tick)}
            </text>
          </g>
        ))}
        {values.map((value, index) => {
          const top = Math.min(y(0), y(value))
          const h = Math.max(1, Math.abs(y(value) - y(0)))
          return (
            <rect
              key={index}
              x={pad.left + index * step + (step - barW) / 2}
              width={barW}
              y={top}
              height={h}
              fill={value >= 0 ? token('colors.chart.2') : token('colors.chart.6')}
              rx="2"
            >
              <title>{`${index} min : ${fmtSigned(value)} or`}</title>
            </rect>
          )
        })}
        {values.length > 0 ? (
          <text
            x={pad.left + extremeIndex * step + step / 2}
            y={extreme >= 0 ? y(extreme) - 4 : y(extreme) + 12}
            textAnchor="middle"
            fill={token('colors.foreground')}
            {...AXIS_TEXT}
          >
            {fmtSigned(extreme)}
          </text>
        ) : null}
        {values.map((_, index) =>
          index % (step < 14 ? 10 : 5) === 0 ? (
            <text
              key={`m${index}`}
              x={pad.left + index * step + step / 2}
              y={height - 6}
              textAnchor="middle"
              fill={muted}
              {...AXIS_TEXT}
            >
              {index} min
            </text>
          ) : null
        )}
        <text x={pad.left + 4} y={pad.top + 8} fill={muted} fontSize="11">
          Avance bleue
        </text>
        <text x={pad.left + 4} y={height - pad.bottom - 6} fill={muted} fontSize="11">
          Avance rouge
        </text>
      </svg>
    </div>
  )
}
