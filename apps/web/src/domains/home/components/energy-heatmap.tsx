import type { HomeDailyPoint } from '@finance-os/home/contracts'
import { css, cva } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { useMemo, useState } from 'react'
import {
  buildHeatmapWeeks,
  formatDayLong,
  formatEuros,
  formatKwh,
  formatMonthShort,
  type HeatCell,
} from '../view-model'

/**
 * Calendar heatmap of daily consumption (sequential, one hue: the Home
 * accent from light to dark). Missing days are hatched, unpublished days are
 * outlined, so absence never reads as low consumption.
 */

const CELL = 11
const GAP = 2
const STEP = CELL + GAP
const TOP = 16
const LEFT = 22

const cell = cva({
  base: { strokeWidth: '1', transitionProperty: 'opacity', transitionDuration: 'fast' },
  variants: {
    level: {
      0: { fill: 'transparent', stroke: 'border' },
      1: { fill: 'domain.accent/15', stroke: 'transparent' },
      2: { fill: 'domain.accent/32', stroke: 'transparent' },
      3: { fill: 'domain.accent/52', stroke: 'transparent' },
      4: { fill: 'domain.accent/74', stroke: 'transparent' },
      5: { fill: 'domain.accent', stroke: 'transparent' },
    },
    missing: { true: { fill: 'url(#home-heat-missing)', stroke: 'warning/70' }, false: {} },
    active: { true: { stroke: 'foreground', strokeWidth: '1.5' }, false: {} },
  },
})

const axisText = css({ fill: 'muted.foreground', fontFamily: 'mono', fontSize: '9px' })
const legendRow = css({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: '3',
  mt: '3',
  fontSize: 'xs',
  color: 'muted.foreground',
})
const swatch = cva({
  base: { display: 'inline-block', w: '2.5', h: '2.5', rounded: '2px', borderWidth: '1px' },
  variants: {
    kind: {
      low: { bg: 'domain.accent/15', borderColor: 'transparent' },
      mid: { bg: 'domain.accent/52', borderColor: 'transparent' },
      high: { bg: 'domain.accent', borderColor: 'transparent' },
      missing: { bg: 'warning/20', borderColor: 'warning/70' },
      pending: { bg: 'transparent', borderColor: 'border' },
    },
  },
})
const readout = css({
  minH: '5',
  mt: '2',
  fontSize: 'xs',
  color: 'muted.foreground',
  fontVariantNumeric: 'tabular-nums',
})

const describe = (target: HeatCell) => {
  const { point } = target
  if (point.status === 'missing') return `${formatDayLong(point.day)} : jour manquant`
  if (point.status === 'pending') return `${formatDayLong(point.day)} : pas encore publié`
  const corrected = point.status === 'corrected' ? ' (corrigé)' : ''
  const cost = point.costMicroEur === null ? '' : `, ${formatEuros(point.costMicroEur)} estimés`
  return `${formatDayLong(point.day)} : ${formatKwh(point.energyWh)}${cost}${corrected}`
}

const WEEKDAY_LABELS = ['lun', '', 'mer', '', 'ven', '', '']

export function EnergyHeatmap({ days }: { days: readonly HomeDailyPoint[] }) {
  const weeks = useMemo(() => buildHeatmapWeeks(days), [days])
  const [active, setActive] = useState<HeatCell | null>(null)
  const width = LEFT + weeks.length * STEP
  const height = TOP + 7 * STEP

  const monthMarks = weeks.flatMap((week, index) => {
    const first = week.cells.find(cellValue => cellValue !== null)
    if (!first) return []
    const previous = weeks[index - 1]?.cells.find(cellValue => cellValue !== null)
    const month = first.day.slice(0, 7)
    return index === 0 || previous?.day.slice(0, 7) !== month ? [{ index, month }] : []
  })

  return (
    <figure>
      {/* Right-to-left scroll origin: on narrow screens the most recent weeks show first. */}
      <styled.div overflowX="auto" pb="1" direction="rtl">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          width="100%"
          className={css({ direction: 'ltr', minW: '640px', display: 'block' })}
          role="img"
          aria-label="Consommation quotidienne sur un an, du plus clair au plus foncé"
          onPointerLeave={() => setActive(null)}
        >
          <defs>
            <pattern
              id="home-heat-missing"
              width="4"
              height="4"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <rect width="4" height="4" className={css({ fill: 'warning/12' })} />
              <line
                x1="0"
                y1="0"
                x2="0"
                y2="4"
                strokeWidth="1.5"
                className={css({ stroke: 'warning/70' })}
              />
            </pattern>
          </defs>
          {monthMarks.map(mark => (
            <text key={mark.month} x={LEFT + mark.index * STEP} y={10} className={axisText}>
              {formatMonthShort(mark.month)}
            </text>
          ))}
          {WEEKDAY_LABELS.map((label, index) =>
            label ? (
              <text key={label} x={0} y={TOP + index * STEP + CELL - 2} className={axisText}>
                {label}
              </text>
            ) : null
          )}
          {weeks.map((week, weekIndex) =>
            week.cells.map((target, weekday) =>
              target ? (
                <rect
                  key={target.day}
                  x={LEFT + weekIndex * STEP}
                  y={TOP + weekday * STEP}
                  width={CELL}
                  height={CELL}
                  rx={2}
                  data-status={target.point.status}
                  className={cell({
                    level: target.level,
                    missing: target.point.status === 'missing',
                    active: active?.day === target.day,
                  })}
                  onPointerEnter={() => setActive(target)}
                />
              ) : null
            )
          )}
        </svg>
      </styled.div>
      <p className={readout} aria-live="polite">
        {active ? describe(active) : 'Survolez un jour pour le détail'}
      </p>
      <div className={legendRow}>
        <span>Moins</span>
        <span className={swatch({ kind: 'low' })} aria-hidden="true" />
        <span className={swatch({ kind: 'mid' })} aria-hidden="true" />
        <span className={swatch({ kind: 'high' })} aria-hidden="true" />
        <span>Plus</span>
        <span className={swatch({ kind: 'missing' })} aria-hidden="true" />
        <span>Manquant</span>
        <span className={swatch({ kind: 'pending' })} aria-hidden="true" />
        <span>Non publié</span>
      </div>
    </figure>
  )
}
