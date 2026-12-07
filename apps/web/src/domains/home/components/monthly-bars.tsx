import type { HomeMonth } from '@finance-os/home/contracts'
import { css, cva } from '@finance-os/styled-system/css'
import { max } from 'd3-array'
import { scaleBand, scaleLinear } from 'd3-scale'
import { useRef, useState } from 'react'
import { useElementWidth } from '@/lib/use-element-width'
import {
  formatChangeBp,
  formatEuros,
  formatKwhCompact,
  formatMonthLong,
  formatMonthShort,
} from '../view-model'

/**
 * Monthly totals, one series (the Home accent). A partial month is drawn
 * lighter and says so in the readout: its total is not comparable as is.
 */

const HEIGHT = 180
const MARGIN = { top: 12, right: 4, bottom: 22, left: 44 }

const bar = cva({
  base: { transitionProperty: 'opacity', transitionDuration: 'fast' },
  variants: {
    complete: { true: { fill: 'domain.accent' }, false: { fill: 'domain.accent/40' } },
    dimmed: { true: { opacity: 0.45 }, false: {} },
  },
})
const gridLine = css({ stroke: 'border/60', strokeWidth: '1' })
const axisText = css({ fill: 'muted.foreground', fontFamily: 'mono', fontSize: '10px' })
const readout = css({
  minH: '5',
  mt: '2',
  fontSize: 'xs',
  color: 'muted.foreground',
  fontVariantNumeric: 'tabular-nums',
})

const describe = (month: HomeMonth) => {
  const partial = month.complete
    ? ''
    : ` (partiel, ${month.daysMeasured} jours sur ${month.daysInMonth})`
  const mom =
    month.momChangeBp === null
      ? ''
      : `, moyenne/jour ${formatChangeBp(month.momChangeBp)} vs mois précédent`
  const cost = month.costMicroEur === null ? '' : `, ${formatEuros(month.costMicroEur)} estimés`
  return `${formatMonthLong(month.month)} : ${formatKwhCompact(month.energyWh)}${partial}${mom}${cost}`
}

export function MonthlyBars({ months }: { months: readonly HomeMonth[] }) {
  const containerRef = useRef<HTMLElement | null>(null)
  const width = useElementWidth(containerRef)
  const [activeMonth, setActiveMonth] = useState<string | null>(null)
  const visible = months.slice(-13)
  const chartWidth = Math.max(width, 280)
  const x = scaleBand()
    .domain(visible.map(month => month.month))
    .range([MARGIN.left, chartWidth - MARGIN.right])
    .paddingInner(0.28)
  const top = max(visible, month => month.energyWh) ?? 0
  const y = scaleLinear()
    .domain([0, top > 0 ? top : 1])
    .nice(3)
    .range([HEIGHT - MARGIN.bottom, MARGIN.top])
  const active = visible.find(month => month.month === activeMonth) ?? null

  return (
    <figure ref={containerRef}>
      <svg
        viewBox={`0 0 ${chartWidth} ${HEIGHT}`}
        width="100%"
        height={HEIGHT}
        role="img"
        aria-label="Consommation totale par mois sur 13 mois"
        onPointerLeave={() => setActiveMonth(null)}
      >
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
              {Math.round(tick / 1000)}
            </text>
          </g>
        ))}
        <text x={0} y={MARGIN.top - 2} className={axisText}>
          kWh
        </text>
        {visible.map((month, index) => {
          const x0 = x(month.month) ?? 0
          const barTop = y(month.energyWh)
          const barHeight = Math.max(0, HEIGHT - MARGIN.bottom - barTop)
          const radius = Math.min(4, barHeight, x.bandwidth() / 2)
          // Rounded data end, square baseline.
          const path = `M${x0},${HEIGHT - MARGIN.bottom}V${barTop + radius}q0,-${radius} ${radius},-${radius}h${x.bandwidth() - 2 * radius}q${radius},0 ${radius},${radius}V${HEIGHT - MARGIN.bottom}Z`
          return (
            <g key={month.month} onPointerEnter={() => setActiveMonth(month.month)}>
              {/* Hit target taller than the mark. */}
              <rect
                x={x0}
                y={MARGIN.top}
                width={x.bandwidth()}
                height={HEIGHT - MARGIN.top - MARGIN.bottom}
                fill="transparent"
              />
              {barHeight > 0 ? (
                <path
                  d={path}
                  className={bar({
                    complete: month.complete,
                    dimmed: activeMonth !== null && activeMonth !== month.month,
                  })}
                />
              ) : null}
              {/* Narrow screens label every other month so labels never collide. */}
              {x.bandwidth() >= 26 || (visible.length - 1 - index) % 2 === 0 ? (
                <text
                  x={x0 + x.bandwidth() / 2}
                  y={HEIGHT - 6}
                  textAnchor="middle"
                  className={axisText}
                >
                  {formatMonthShort(month.month).replace('.', '')}
                </text>
              ) : null}
            </g>
          )
        })}
      </svg>
      <p className={readout} aria-live="polite">
        {active ? describe(active) : 'Survolez un mois pour le détail'}
      </p>
    </figure>
  )
}
