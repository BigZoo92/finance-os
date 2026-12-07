import type { HomeIntraday } from '@finance-os/home/contracts'
import { css } from '@finance-os/styled-system/css'
import { max } from 'd3-array'
import { scaleLinear } from 'd3-scale'
import { area, curveStepAfter, line } from 'd3-shape'
import { useRef, useState } from 'react'
import { useElementWidth } from '@/lib/use-element-width'
import { formatKwh, formatWatts } from '../view-model'

/**
 * Intraday load curve: average power per interval as a step area. Off-peak
 * intervals sit on a shaded band labelled "Heures creuses", so the HP/HC
 * split never relies on color alone. 23 and 25 hour days keep every interval.
 */

const HEIGHT = 200
const MARGIN = { top: 16, right: 8, bottom: 22, left: 48 }

const areaFill = css({ fill: 'domain.accent/18' })
const lineStroke = css({ fill: 'none', stroke: 'domain.accent', strokeWidth: '2' })
const offPeakBand = css({ fill: 'foreground/6' })
const gridLine = css({ stroke: 'border/60', strokeWidth: '1' })
const crosshair = css({ stroke: 'foreground/40', strokeWidth: '1' })
const axisText = css({ fill: 'muted.foreground', fontFamily: 'mono', fontSize: '10px' })
const readout = css({
  minH: '5',
  mt: '2',
  fontSize: 'xs',
  color: 'muted.foreground',
  fontVariantNumeric: 'tabular-nums',
})
const legend = css({
  display: 'flex',
  gap: '4',
  mt: '2',
  fontSize: 'xs',
  color: 'muted.foreground',
  alignItems: 'center',
})
const legendSwatch = css({
  display: 'inline-block',
  w: '3',
  h: '2.5',
  bg: 'foreground/6',
  borderWidth: '1px',
  borderColor: 'border',
  mr: '1.5',
})

export function IntradayCurve({ intraday }: { intraday: HomeIntraday }) {
  const containerRef = useRef<HTMLElement | null>(null)
  const width = useElementWidth(containerRef)
  const [activeIndex, setActiveIndex] = useState<number | null>(null)
  const chartWidth = Math.max(width, 280)
  const points = intraday.points
  const count = points.length
  const x = scaleLinear()
    .domain([0, Math.max(1, count)])
    .range([MARGIN.left, chartWidth - MARGIN.right])
  const top = max(points, point => point.averagePowerW) ?? 0
  const y = scaleLinear()
    .domain([0, top > 0 ? top : 1])
    .nice(3)
    .range([HEIGHT - MARGIN.bottom, MARGIN.top])
  // Repeat the last value so the final step reaches the end of the day.
  const stepped = [
    ...points.map((point, index) => ({ index, value: point.averagePowerW })),
    { index: count, value: points.at(-1)?.averagePowerW ?? 0 },
  ]
  const areaPath = area<{ index: number; value: number }>()
    .x(d => x(d.index))
    .y0(HEIGHT - MARGIN.bottom)
    .y1(d => y(d.value))
    .curve(curveStepAfter)(stepped)
  const linePath = line<{ index: number; value: number }>()
    .x(d => x(d.index))
    .y(d => y(d.value))
    .curve(curveStepAfter)(stepped)
  const hourTicks = points
    .map((point, index) => ({ index, label: point.localStart }))
    .filter(tick => tick.label.endsWith(':00') && Number(tick.label.slice(0, 2)) % 6 === 0)
  const active = activeIndex === null ? null : (points[activeIndex] ?? null)
  const hasOffPeak = points.some(point => point.period === 'off_peak')

  return (
    <figure ref={containerRef}>
      <svg
        viewBox={`0 0 ${chartWidth} ${HEIGHT}`}
        width="100%"
        height={HEIGHT}
        role="img"
        aria-label={`Puissance moyenne par tranche de ${intraday.intervalMinutes} minutes`}
        onPointerLeave={() => setActiveIndex(null)}
        onPointerMove={event => {
          const box = event.currentTarget.getBoundingClientRect()
          const scale = box.width > 0 ? chartWidth / box.width : 1
          const index = Math.floor(x.invert((event.clientX - box.left) * scale))
          setActiveIndex(index >= 0 && index < count ? index : null)
        }}
      >
        {points.map((point, index) =>
          point.period === 'off_peak' ? (
            <rect
              key={point.startUtc}
              x={x(index)}
              y={MARGIN.top}
              width={Math.max(0, x(index + 1) - x(index))}
              height={HEIGHT - MARGIN.top - MARGIN.bottom}
              className={offPeakBand}
            />
          ) : null
        )}
        {y.ticks(3).map(tick => (
          <g key={tick}>
            <line
              x1={MARGIN.left}
              x2={chartWidth - MARGIN.right}
              y1={y(tick)}
              y2={y(tick)}
              className={gridLine}
            />
            <text x={MARGIN.left - 6} y={y(tick) + 3} textAnchor="end" className={axisText}>
              {tick >= 1000 ? `${tick / 1000} k` : tick}
            </text>
          </g>
        ))}
        <text x={0} y={MARGIN.top - 4} className={axisText}>
          W
        </text>
        {areaPath ? <path d={areaPath} className={areaFill} /> : null}
        {linePath ? <path d={linePath} className={lineStroke} /> : null}
        {hourTicks.map(tick => (
          <text
            key={`${tick.index}-${tick.label}`}
            x={x(tick.index)}
            y={HEIGHT - 6}
            textAnchor="middle"
            className={axisText}
          >
            {tick.label.slice(0, 2)}h
          </text>
        ))}
        {active && activeIndex !== null ? (
          <line
            x1={x(activeIndex + 0.5)}
            x2={x(activeIndex + 0.5)}
            y1={MARGIN.top}
            y2={HEIGHT - MARGIN.bottom}
            className={crosshair}
          />
        ) : null}
      </svg>
      <p className={readout} aria-live="polite">
        {active
          ? `${active.localStart} : ${formatWatts(active.averagePowerW)} en moyenne${active.period === 'off_peak' ? ', heures creuses' : active.period === 'peak' ? ', heures pleines' : ''}`
          : `Total ${formatKwh(intraday.energyWh)}, pic ${formatWatts(intraday.peakPowerW)}${intraday.hoursInDay === 24 ? '' : `, journée de ${intraday.hoursInDay} h`}`}
      </p>
      {hasOffPeak ? (
        <div className={legend}>
          <span>
            <span className={legendSwatch} aria-hidden="true" />
            Heures creuses
          </span>
          {intraday.offPeakEnergyWh !== null ? (
            <span>{formatKwh(intraday.offPeakEnergyWh)} en heures creuses</span>
          ) : null}
        </div>
      ) : null}
    </figure>
  )
}
