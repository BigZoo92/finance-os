import type { HomeMonth } from '@finance-os/home/contracts'
import { css, cx } from '@finance-os/styled-system/css'
import { scaleLinear } from 'd3-scale'
import { useRef } from 'react'
import { useElementWidth } from '@/lib/use-element-width'
import {
  comparableMomBp,
  formatChangeBp,
  formatEuros,
  formatKwhCompact,
  formatKwhNumber,
  formatMonthLong,
  formatMonthShort,
} from '../view-model'
import {
  axisText,
  baseLine,
  chartSvg,
  gridLine,
  readout,
  useChartCursor,
  valueText,
} from './chart-kit'

/**
 * Monthly totals, one series (the Home accent), the total on each cap. Under the month, the
 * change of the daily average against the previous month, shown only when both months are
 * measured enough to compare; a partial month is drawn lighter and says how many days it holds.
 */

const HEIGHT = 196
const MARGIN = { top: 20, right: 4, bottom: 34, left: 8 }

const barFill = css({ fill: 'domain.accent' })
const barPartial = css({ fill: 'domain.accent/40' })
const dimmed = css({ opacity: '0.45' })

const describe = (month: HomeMonth, momBp: number | null) => {
  const partial = month.complete ? '' : ` (${month.daysMeasured} jours sur ${month.daysInMonth})`
  const mom = momBp === null ? '' : `, moyenne par jour ${formatChangeBp(momBp)} sur un mois`
  const cost = month.costMicroEur === null ? '' : `, ${formatEuros(month.costMicroEur)} estimés`
  return `${formatMonthLong(month.month)} : ${formatKwhCompact(month.energyWh)}${partial}${mom}${cost}`
}

export function MonthlyBars({
  months,
  latestDay,
}: {
  months: readonly HomeMonth[]
  latestDay: string | null
}) {
  const containerRef = useRef<HTMLElement | null>(null)
  const width = Math.max(useElementWidth(containerRef), 280)
  const offset = Math.max(0, months.length - 13)
  const visible = months.slice(offset)
  const { index, setIndex, svgProps } = useChartCursor(visible.length)
  // One band per month; the bar is capped at 24 px and centered, the rest of the band is air.
  const band = (width - MARGIN.left - MARGIN.right) / Math.max(1, visible.length)
  const barWidth = Math.min(24, band * 0.8)
  const top = Math.max(0, ...visible.map(month => month.energyWh))
  const y = scaleLinear()
    .domain([0, top > 0 ? top : 1])
    .nice(3)
    .range([HEIGHT - MARGIN.bottom, MARGIN.top])
  const baseline = HEIGHT - MARGIN.bottom
  // Narrow bands label every other month, counted from the latest, so labels never collide.
  const everyOther = band < 34
  // Resting readout: the latest month.
  const shownIndex = index ?? visible.length - 1
  const shown = visible[shownIndex] ?? null

  return (
    <figure ref={containerRef}>
      <svg
        viewBox={`0 0 ${width} ${HEIGHT}`}
        width="100%"
        height={HEIGHT}
        role="img"
        aria-label={`Consommation totale par mois en kWh, ${visible.length} mois`}
        className={chartSvg}
        {...svgProps}
      >
        {y
          .ticks(3)
          .filter(tick => tick > 0)
          .map(tick => (
            <line
              key={tick}
              x1={MARGIN.left}
              x2={width - MARGIN.right}
              y1={y(tick)}
              y2={y(tick)}
              className={gridLine}
            />
          ))}
        {visible.map((month, position) => {
          const center = MARGIN.left + (position + 0.5) * band
          const x0 = center - barWidth / 2
          const barTop = y(month.energyWh)
          const barHeight = Math.max(0, baseline - barTop)
          const radius = Math.min(4, barHeight, barWidth / 2)
          const momBp = comparableMomBp(months, offset + position, latestDay)
          const labelled = !everyOther || (visible.length - 1 - position) % 2 === 0
          return (
            <g key={month.month} onPointerEnter={() => setIndex(position)}>
              {/* Hit target: the whole band, taller than the mark. */}
              <rect
                x={MARGIN.left + position * band}
                y={MARGIN.top}
                width={band}
                height={HEIGHT - MARGIN.top}
                fill="transparent"
              />
              {barHeight > 0 ? (
                <path
                  d={`M${x0},${baseline}V${barTop + radius}q0,-${radius} ${radius},-${radius}h${barWidth - 2 * radius}q${radius},0 ${radius},${radius}V${baseline}Z`}
                  className={cx(
                    month.complete ? barFill : barPartial,
                    index !== null && index !== position && dimmed
                  )}
                />
              ) : null}
              {labelled && barHeight > 0 ? (
                <text x={center} y={barTop - 6} textAnchor="middle" className={valueText}>
                  {formatKwhNumber(month.energyWh)}
                </text>
              ) : null}
              {labelled ? (
                <>
                  <text x={center} y={HEIGHT - 19} textAnchor="middle" className={axisText}>
                    {formatMonthShort(month.month).replace('.', '')}
                  </text>
                  <text x={center} y={HEIGHT - 6} textAnchor="middle" className={axisText}>
                    {month.complete
                      ? momBp === null
                        ? ''
                        : formatChangeBp(momBp).replace(',0 ', ' ')
                      : `${month.daysMeasured} j`}
                  </text>
                </>
              ) : null}
            </g>
          )
        })}
        <line
          x1={MARGIN.left}
          x2={width - MARGIN.right}
          y1={baseline}
          y2={baseline}
          className={baseLine}
        />
      </svg>
      <p className={readout} aria-live="polite">
        {shown ? describe(shown, comparableMomBp(months, offset + shownIndex, latestDay)) : null}
      </p>
    </figure>
  )
}
