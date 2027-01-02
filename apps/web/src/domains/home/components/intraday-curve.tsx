import type { HomeIntraday } from '@finance-os/home/contracts'
import { css } from '@finance-os/styled-system/css'
import { scaleLinear } from 'd3-scale'
import { useRef } from 'react'
import { useElementWidth } from '@/lib/use-element-width'
import { formatKwh, formatPowerTick, formatWatts } from '../view-model'
import { axisText, baseLine, chartSvg, gridLine, readout, useChartCursor } from './chart-kit'

/**
 * Intraday load curve: average power per interval as a step line over a light wash. Off-peak
 * intervals sit on shaded bands labelled `HC` in place, so the HP/HC split never relies on
 * color alone; the resting readout gives the day's total, peak and off-peak share. 23 and 25
 * hour days keep every interval.
 */

const HEIGHT = 196
const MARGIN = { top: 20, right: 8, bottom: 22, left: 40 }

const areaFill = css({ fill: 'domain.accent/10' })
const lineStroke = css({
  fill: 'none',
  stroke: 'domain.accent',
  strokeWidth: '2',
  strokeLinejoin: 'round',
})
const offPeakBand = css({ fill: 'foreground/6' })
const crosshair = css({ stroke: 'foreground/40', strokeWidth: '1' })
const shareFormat = new Intl.NumberFormat('fr-FR', { style: 'percent', maximumFractionDigits: 0 })

export const offPeakShare = (intraday: HomeIntraday) =>
  intraday.offPeakEnergyWh === null || intraday.energyWh === 0
    ? null
    : shareFormat.format(intraday.offPeakEnergyWh / intraday.energyWh)

export function IntradayCurve({ intraday }: { intraday: HomeIntraday }) {
  const containerRef = useRef<HTMLElement | null>(null)
  const width = Math.max(useElementWidth(containerRef), 280)
  const points = intraday.points
  const count = points.length
  const { index, setIndex, svgProps } = useChartCursor(count)
  const x = scaleLinear()
    .domain([0, Math.max(1, count)])
    .range([MARGIN.left, width - MARGIN.right])
  const top = Math.max(0, ...points.map(point => point.averagePowerW))
  const y = scaleLinear()
    .domain([0, top > 0 ? top : 1])
    .nice(3)
    .range([HEIGHT - MARGIN.bottom, MARGIN.top])
  // Step-after path: each interval holds its value until the next one starts, and the last
  // one reaches the end of the day. Drawn by hand, no shape library needed for steps.
  const steps = points
    .map((point, position) => `V${y(point.averagePowerW)}H${x(position + 1)}`)
    .join('')
  const linePath = count ? `M${x(0)},${y(points[0]?.averagePowerW ?? 0)}${steps}` : null
  const areaPath = count
    ? `M${x(0)},${HEIGHT - MARGIN.bottom}${steps}V${HEIGHT - MARGIN.bottom}Z`
    : null
  const hourTicks = points
    .map((point, position) => ({ position, label: point.localStart }))
    .filter(tick => tick.label.endsWith(':00') && Number(tick.label.slice(0, 2)) % 6 === 0)
  // Off-peak runs, each labelled once in place.
  const bands: Array<{ from: number; to: number }> = []
  points.forEach((point, position) => {
    if (point.period !== 'off_peak') return
    const last = bands.at(-1)
    if (last && last.to === position) last.to = position + 1
    else bands.push({ from: position, to: position + 1 })
  })
  const active = index === null ? null : (points[index] ?? null)
  const share = offPeakShare(intraday)

  return (
    <figure ref={containerRef}>
      <svg
        viewBox={`0 0 ${width} ${HEIGHT}`}
        width="100%"
        height={HEIGHT}
        role="img"
        aria-label={`Puissance moyenne en watts par tranche de ${intraday.intervalMinutes} minutes`}
        className={chartSvg}
        onPointerMove={event => {
          const box = event.currentTarget.getBoundingClientRect()
          const scale = box.width > 0 ? width / box.width : 1
          const position = Math.floor(x.invert((event.clientX - box.left) * scale))
          setIndex(position >= 0 && position < count ? position : null)
        }}
        {...svgProps}
      >
        {bands.map(band => (
          <g key={band.from}>
            <rect
              x={x(band.from)}
              y={MARGIN.top}
              width={Math.max(0, x(band.to) - x(band.from))}
              height={HEIGHT - MARGIN.top - MARGIN.bottom}
              className={offPeakBand}
            />
            {x(band.to) - x(band.from) >= 22 ? (
              <text x={x(band.from) + 4} y={MARGIN.top - 6} className={axisText}>
                HC
              </text>
            ) : null}
          </g>
        ))}
        {y
          .ticks(3)
          .filter(tick => tick > 0)
          .map(tick => (
            <g key={tick}>
              <line
                x1={MARGIN.left}
                x2={width - MARGIN.right}
                y1={y(tick)}
                y2={y(tick)}
                className={gridLine}
              />
              <text x={MARGIN.left - 6} y={y(tick) + 3} textAnchor="end" className={axisText}>
                {formatPowerTick(tick)}
              </text>
            </g>
          ))}
        <text x={0} y={MARGIN.top - 6} className={axisText}>
          W
        </text>
        {areaPath ? <path d={areaPath} className={areaFill} /> : null}
        {linePath ? <path d={linePath} className={lineStroke} /> : null}
        <line
          x1={MARGIN.left}
          x2={width - MARGIN.right}
          y1={HEIGHT - MARGIN.bottom}
          y2={HEIGHT - MARGIN.bottom}
          className={baseLine}
        />
        {hourTicks.map(tick => (
          <text
            key={`${tick.position}-${tick.label}`}
            x={x(tick.position)}
            y={HEIGHT - 6}
            textAnchor="middle"
            className={axisText}
          >
            {tick.label.slice(0, 2)}h
          </text>
        ))}
        {index !== null ? (
          <line
            x1={x(index + 0.5)}
            x2={x(index + 0.5)}
            y1={MARGIN.top}
            y2={HEIGHT - MARGIN.bottom}
            className={crosshair}
          />
        ) : null}
      </svg>
      <p className={readout} aria-live="polite">
        {active ? (
          `${active.localStart} : ${formatWatts(active.averagePowerW)} en moyenne${active.period === 'off_peak' ? ', heures creuses' : active.period === 'peak' ? ', heures pleines' : ''}`
        ) : (
          <>
            Total <b>{formatKwh(intraday.energyWh)}</b>, pic{' '}
            <b>{formatWatts(intraday.peakPowerW)}</b>
            {share ? (
              <>
                , heures creuses <b>{share}</b>
              </>
            ) : null}
            {intraday.hoursInDay === 24 ? '' : `, journée de ${intraday.hoursInDay} h`}
          </>
        )}
      </p>
    </figure>
  )
}
