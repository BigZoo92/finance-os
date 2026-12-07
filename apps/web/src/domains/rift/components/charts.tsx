/**
 * Small SVG charts for RIFT//OS (one axis, thin marks, legend or direct labels,
 * native tooltips through <title>, a text or table alternative next to each).
 * Colors come from tokens: domain accent for the subject, positive and negative
 * for outcomes, muted for context. Nothing animates on first paint.
 */
import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { token } from '@finance-os/styled-system/tokens'
import { fmtInt, fmtSigned } from '../format'
import { extent, linePath, scaleLinear, toMapPoint } from '../view-models'

const svgBlock = css({ display: 'block', w: 'full', h: 'auto', overflow: 'visible' })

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
  const y = scaleLinear(domain, [height, 0])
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
        d={linePath(values, width, height, domain)}
        fill="none"
        stroke={token('colors.domain.accent')}
        strokeWidth="2"
        strokeLinejoin="round"
      />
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
 * Twin Universe currents: quantile bands of comparable games after minute t, the
 * median as a line, the target game's observed path as a dashed line.
 */
export function BandChart({
  bands,
  actual,
  label,
  width = 640,
  height = 220,
}: {
  bands: readonly Band[]
  actual: readonly { minute: number; value: number }[]
  label: string
  width?: number
  height?: number
}) {
  if (bands.length < 2) return null
  const pad = { left: 44, right: 12, top: 10, bottom: 22 }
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
  const ticks = [yMin, 0, yMax].filter((value, index, list) => list.indexOf(value) === index)
  return (
    <figure className={css({ display: 'grid', gap: '2' })}>
      <svg viewBox={`0 0 ${width} ${height}`} className={svgBlock} role="img" aria-label={label}>
        <title>{label}</title>
        {ticks.map(tick => (
          <g key={tick}>
            <line
              x1={pad.left}
              x2={width - pad.right}
              y1={y(tick)}
              y2={y(tick)}
              stroke={token('colors.border')}
              strokeWidth="1"
              strokeDasharray={tick === 0 ? undefined : '2 4'}
            />
            <text
              x={pad.left - 6}
              y={y(tick) + 4}
              textAnchor="end"
              fontSize="10"
              fill={token('colors.muted.foreground')}
              fontFamily="var(--fonts-mono)"
            >
              {fmtSigned(tick)}
            </text>
          </g>
        ))}
        <path d={area('p10', 'p90')} fill={accent} fillOpacity="0.12" />
        <path d={area('p25', 'p75')} fill={accent} fillOpacity="0.22" />
        <path
          d={bands
            .map((band, index) => `${index === 0 ? 'M' : 'L'}${x(band.minute)},${y(band.p50)}`)
            .join('')}
          fill="none"
          stroke={accent}
          strokeWidth="2"
        />
        {actual.length > 1 ? (
          <path
            d={actual
              .map(
                (point, index) => `${index === 0 ? 'M' : 'L'}${x(point.minute)},${y(point.value)}`
              )
              .join('')}
            fill="none"
            stroke={token('colors.foreground')}
            strokeWidth="2"
            strokeDasharray="5 4"
          />
        ) : null}
        {bands
          .filter((_, index) => index % 5 === 0)
          .map(band => (
            <text
              key={band.minute}
              x={x(band.minute)}
              y={height - 6}
              textAnchor="middle"
              fontSize="10"
              fill={token('colors.muted.foreground')}
              fontFamily="var(--fonts-mono)"
            >
              {band.minute} min
            </text>
          ))}
      </svg>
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
        <LegendSwatch kind="dashed" label="Votre partie (observée)" />
      </figcaption>
    </figure>
  )
}

function LegendSwatch({
  kind,
  label,
}: {
  kind: 'band' | 'line' | 'dashed' | 'dot'
  label: string
}) {
  return (
    <styled.span display="inline-flex" alignItems="center" gap="1.5">
      <svg width="18" height="8" aria-hidden="true">
        {kind === 'band' ? (
          <rect width="18" height="8" fill={token('colors.domain.accent')} fillOpacity="0.2" />
        ) : null}
        {kind === 'line' ? (
          <line
            x1="0"
            x2="18"
            y1="4"
            y2="4"
            stroke={token('colors.domain.accent')}
            strokeWidth="2"
          />
        ) : null}
        {kind === 'dashed' ? (
          <line
            x1="0"
            x2="18"
            y1="4"
            y2="4"
            stroke={token('colors.foreground')}
            strokeWidth="2"
            strokeDasharray="4 3"
          />
        ) : null}
        {kind === 'dot' ? (
          <circle cx="9" cy="4" r="3" fill={token('colors.domain.accent')} />
        ) : null}
      </svg>
      {label}
    </styled.span>
  )
}

export { LegendSwatch }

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

/** Horizontal diverging bars around zero (team gold difference per minute). */
export function DivergingColumns({
  values,
  label,
  width = 640,
  height = 140,
}: {
  values: readonly number[]
  label: string
  width?: number
  height?: number
}) {
  const [min, max] = extent([...values, 0])
  const bound = Math.max(Math.abs(min), Math.abs(max))
  const y = scaleLinear([-bound, bound], [height, 0])
  const step = width / Math.max(1, values.length)
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className={svgBlock} role="img" aria-label={label}>
      <title>{label}</title>
      <line x1="0" x2={width} y1={y(0)} y2={y(0)} stroke={token('colors.border')} />
      {values.map((value, index) => (
        <rect
          key={index}
          x={index * step + 1}
          width={Math.max(1, step - 2)}
          y={Math.min(y(0), y(value))}
          height={Math.max(1, Math.abs(y(value) - y(0)))}
          fill={value >= 0 ? token('colors.positive') : token('colors.negative')}
          rx="1"
        >
          <title>{`${index} min : ${fmtSigned(value)} or`}</title>
        </rect>
      ))}
    </svg>
  )
}
