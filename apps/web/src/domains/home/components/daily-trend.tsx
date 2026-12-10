import type { HomeDailyPoint } from '@finance-os/home/contracts'
import { css } from '@finance-os/styled-system/css'
import { scaleLinear } from 'd3-scale'
import { useMemo, useRef } from 'react'
import { useElementWidth } from '@/lib/use-element-width'
import { formatDayShort, historyWindow } from '../view-model'
import {
  axisText,
  baseLine,
  chartSvg,
  gridLine,
  readout,
  useChartCursor,
  valueText,
} from './chart-kit'
import { describeDay } from './energy-heatmap'

/**
 * Daily consumption as thin columns (one series, the Home accent) over the last 13 weeks at
 * most, starting at the first reading. A dashed rule marks the 30-day average, labelled where
 * it ends. A missing day keeps its slot with a hatched stub at the baseline and an unpublished
 * day a dashed one, so a gap never reads as a low day.
 */

const HEIGHT = 168
const MARGIN = { top: 18, right: 52, bottom: 22, left: 32 }
const STUB = 5

const column = css({ fill: 'domain.accent/70', transitionProperty: 'fill' })
const columnActive = css({ fill: 'domain.accent' })
const stubMissing = css({ fill: 'url(#home-heat-missing)', stroke: 'warning/70' })
const stubPending = css({ fill: 'none', stroke: 'border', strokeDasharray: '2 2' })
const average = css({ stroke: 'foreground/45', strokeWidth: '1', strokeDasharray: '3 3' })
const cursor = css({ fill: 'foreground/6' })

const decimal = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 })
const kwh = (wh: number) => decimal.format(Math.round(wh / 100) / 10)

export function DailyTrend({
  days,
  averageWh,
}: {
  days: readonly HomeDailyPoint[]
  averageWh: number | null
}) {
  const containerRef = useRef<HTMLElement | null>(null)
  const width = Math.max(useElementWidth(containerRef), 280)
  const points = useMemo(() => historyWindow(days, 91), [days])
  const { index, setIndex, svgProps } = useChartCursor(points.length)
  const band = (width - MARGIN.left - MARGIN.right) / Math.max(1, points.length)
  const barWidth = Math.max(2, Math.min(14, band * 0.7))
  const xOf = (position: number) => MARGIN.left + position * band + (band - barWidth) / 2
  const top = Math.max(0, ...points.map(point => point.energyWh ?? 0))
  const y = scaleLinear()
    .domain([0, top > 0 ? top : 1])
    .nice(3)
    .range([HEIGHT - MARGIN.bottom, MARGIN.top])
  const baseline = HEIGHT - MARGIN.bottom

  let latest = -1
  let peak = -1
  points.forEach((point, position) => {
    if (point.energyWh === null) return
    latest = position
    if (peak < 0 || point.energyWh > (points[peak]?.energyWh ?? 0)) peak = position
  })
  const shown = points[index ?? latest] ?? null
  // Date ticks on the first of each month, plus the first day, never closer than 44 px.
  const ticks: Array<{ x: number; label: string }> = []
  for (const [position, point] of points.entries()) {
    const x = xOf(position) + barWidth / 2
    const previous = ticks.at(-1)?.x ?? -Infinity
    if ((position === 0 || point.day.endsWith('-01')) && x - previous >= 44) {
      ticks.push({ x, label: formatDayShort(point.day) })
    }
  }
  const labels = [...new Set([peak, latest])].filter(position => position >= 0)

  return (
    <figure ref={containerRef}>
      <svg
        viewBox={`0 0 ${width} ${HEIGHT}`}
        width="100%"
        height={HEIGHT}
        role="img"
        aria-label="Consommation par jour en kWh"
        className={chartSvg}
        onPointerMove={event => {
          const box = event.currentTarget.getBoundingClientRect()
          const scale = box.width > 0 ? width / box.width : 1
          const position = Math.floor(((event.clientX - box.left) * scale - MARGIN.left) / band)
          setIndex(position >= 0 && position < points.length ? position : null)
        }}
        {...svgProps}
      >
        {y.ticks(3).map(tick => (
          <g key={tick}>
            {tick > 0 ? (
              <line
                x1={MARGIN.left}
                x2={width - MARGIN.right}
                y1={y(tick)}
                y2={y(tick)}
                className={gridLine}
              />
            ) : null}
            <text x={MARGIN.left - 6} y={y(tick) + 3} textAnchor="end" className={axisText}>
              {Math.round(tick / 1000)}
            </text>
          </g>
        ))}
        <text x={0} y={MARGIN.top - 8} className={axisText}>
          kWh
        </text>
        {index !== null ? (
          <rect
            x={MARGIN.left + index * band}
            y={MARGIN.top}
            width={band}
            height={baseline - MARGIN.top}
            className={cursor}
          />
        ) : null}
        {points.map((point, position) => {
          const x = xOf(position)
          if (point.energyWh === null) {
            if (point.before) return null
            return (
              <rect
                key={point.day}
                x={x}
                y={baseline - STUB}
                width={barWidth}
                height={STUB}
                data-status={point.status}
                className={point.status === 'missing' ? stubMissing : stubPending}
              />
            )
          }
          const barTop = y(point.energyWh)
          const radius = Math.min(3, barWidth / 2, baseline - barTop)
          return (
            <path
              key={point.day}
              data-status={point.status}
              d={`M${x},${baseline}V${barTop + radius}q0,-${radius} ${radius},-${radius}h${barWidth - 2 * radius}q${radius},0 ${radius},${radius}V${baseline}Z`}
              className={position === index ? columnActive : column}
            />
          )
        })}
        <line
          x1={MARGIN.left}
          x2={width - MARGIN.right}
          y1={baseline}
          y2={baseline}
          className={baseLine}
        />
        {averageWh !== null ? (
          <g>
            <line
              x1={MARGIN.left}
              x2={width - MARGIN.right + 4}
              y1={y(averageWh)}
              y2={y(averageWh)}
              className={average}
            />
            <text x={width - MARGIN.right + 8} y={y(averageWh) + 3} className={axisText}>
              moy. {kwh(averageWh)}
            </text>
          </g>
        ) : null}
        {labels.map(position => {
          const point = points[position]
          if (!point || point.energyWh === null) return null
          return (
            <text
              key={point.day}
              x={xOf(position) + barWidth / 2}
              y={y(point.energyWh) - 5}
              textAnchor="middle"
              className={valueText}
            >
              {kwh(point.energyWh)}
            </text>
          )
        })}
        {ticks.map(tick => (
          <text key={tick.label} x={tick.x} y={HEIGHT - 6} textAnchor="middle" className={axisText}>
            {tick.label}
          </text>
        ))}
      </svg>
      <p className={readout} aria-live="polite">
        {shown ? describeDay(shown) : null}
      </p>
    </figure>
  )
}
