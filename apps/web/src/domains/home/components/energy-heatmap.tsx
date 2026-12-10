import type { HomeDailyPoint } from '@finance-os/home/contracts'
import { css, cva, cx } from '@finance-os/styled-system/css'
import { useMemo } from 'react'
import {
  buildHeatmapWeeks,
  formatDayLong,
  formatEuros,
  formatKwh,
  formatMonthShort,
  type HeatCell,
} from '../view-model'
import { axisText, chartSvg, readout, useChartCursor } from './chart-kit'

/**
 * Calendar heatmap of daily consumption (sequential, one hue: the Home accent from light to
 * dark), weeks as columns. It starts on the Monday of the first reading, so a short history
 * is a short calendar, not a year of blanks. Missing days are hatched, unpublished days have
 * a dashed outline, corrected days a ring: absence never reads as low consumption.
 */

const cell = cva({
  base: { strokeWidth: '1' },
  variants: {
    level: {
      0: { fill: 'transparent', stroke: 'border/70' },
      1: { fill: 'domain.accent/15', stroke: 'transparent' },
      2: { fill: 'domain.accent/32', stroke: 'transparent' },
      3: { fill: 'domain.accent/52', stroke: 'transparent' },
      4: { fill: 'domain.accent/74', stroke: 'transparent' },
      5: { fill: 'domain.accent', stroke: 'transparent' },
    },
    status: {
      measured: {},
      corrected: { stroke: 'foreground/60' },
      missing: { fill: 'url(#home-heat-missing)', stroke: 'warning/70' },
      pending: { strokeDasharray: '2 2' },
      before: { stroke: 'border/40' },
    },
    active: { true: { stroke: 'foreground', strokeWidth: '1.5' }, false: {} },
  },
})

const wideSvg = css({ minW: '640px' })
const scrollFromRight = css({ direction: 'rtl' })

const legendRow = css({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: '3',
  rowGap: '1',
  mt: '1',
  textStyle: 'xs',
  color: 'muted.foreground',
  '& > span': { display: 'inline-flex', alignItems: 'center', gap: '1.5' },
})
const swatch = cva({
  base: { display: 'inline-block', w: '2.5', h: '2.5', rounded: '2px', borderWidth: '1px' },
  variants: {
    kind: {
      low: { bg: 'domain.accent/15', borderColor: 'transparent' },
      mid: { bg: 'domain.accent/52', borderColor: 'transparent' },
      high: { bg: 'domain.accent', borderColor: 'transparent' },
      missing: { bg: 'warning/20', borderColor: 'warning/70' },
      corrected: { bg: 'domain.accent/52', borderColor: 'foreground/60' },
      pending: { bg: 'transparent', borderColor: 'border', borderStyle: 'dashed' },
    },
  },
})

export const describeDay = (point: HomeDailyPoint & { before?: boolean }) => {
  const day = formatDayLong(point.day)
  if (point.before) return `${day} : avant le premier relevé`
  if (point.status === 'missing') return `${day} : jour manquant`
  if (point.status === 'pending') return `${day} : pas encore publié`
  const corrected = point.status === 'corrected' ? ' (corrigé)' : ''
  const cost = point.costMicroEur === null ? '' : `, ${formatEuros(point.costMicroEur)} estimés`
  return `${day} : ${formatKwh(point.energyWh)}${cost}${corrected}`
}

const WEEKDAY_LABELS = ['lun', '', 'mer', '', 'ven', '', '']

export function EnergyHeatmap({ days }: { days: readonly HomeDailyPoint[] }) {
  const weeks = useMemo(() => buildHeatmapWeeks(days), [days])
  const cells = useMemo(
    () =>
      weeks.flatMap((week, column) =>
        week.cells.flatMap((target, row) => (target ? [{ target, column, row }] : []))
      ),
    [weeks]
  )
  const { index, setIndex, svgProps } = useChartCursor(cells.length, 7, 1)
  // A short history gets larger cells drawn at their natural size; a year fills the width.
  const compact = weeks.length <= 26
  const size = compact ? 16 : 11
  const step = size + (compact ? 3 : 2)
  const top = 16
  const left = 24
  const width = left + weeks.length * step
  const height = top + 7 * step
  // At rest the readout stays empty (its height reserved): the daily columns above already
  // state the latest day, so the calendar only speaks for the day under the cursor.
  const shown: HeatCell | null = index === null ? null : (cells[index]?.target ?? null)
  const has = (status: HomeDailyPoint['status']) =>
    cells.some(({ target }) => target.point.status === status && !target.point.before)

  const monthMarks = weeks.flatMap((week, column) => {
    const first = week.cells.find(value => value !== null)
    const previous = weeks[column - 1]?.cells.find(value => value !== null)
    if (!first) return []
    const month = first.day.slice(0, 7)
    return column === 0 || previous?.day.slice(0, 7) !== month ? [{ column, month }] : []
  })

  return (
    <figure>
      {/* A year scrolls from the right: on narrow screens the most recent weeks show first. */}
      <div className={cx(css({ overflowX: 'auto', pb: '1' }), !compact && scrollFromRight)}>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          width={compact ? width : '100%'}
          height={compact ? height : undefined}
          className={cx(chartSvg, css({ direction: 'ltr' }), !compact && wideSvg)}
          role="img"
          aria-label="Calendrier de la consommation quotidienne, du plus clair au plus foncé"
          {...svgProps}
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
            <text key={mark.month} x={left + mark.column * step} y={10} className={axisText}>
              {formatMonthShort(mark.month)}
            </text>
          ))}
          {WEEKDAY_LABELS.map((label, row) =>
            label ? (
              <text key={label} x={0} y={top + row * step + size - 3} className={axisText}>
                {label}
              </text>
            ) : null
          )}
          {cells.map(({ target, column, row }, position) => (
            <rect
              key={target.day}
              x={left + column * step}
              y={top + row * step}
              width={size}
              height={size}
              rx={2}
              data-status={target.point.before ? 'before' : target.point.status}
              className={cell({
                level: target.level,
                status: target.point.before ? 'before' : target.point.status,
                active: shown?.day === target.day,
              })}
              onPointerEnter={() => setIndex(position)}
            />
          ))}
        </svg>
      </div>
      <p className={readout} aria-live="polite">
        {shown ? describeDay(shown.point) : null}
      </p>
      <div className={legendRow}>
        <span>
          Moins
          <span className={swatch({ kind: 'low' })} aria-hidden="true" />
          <span className={swatch({ kind: 'mid' })} aria-hidden="true" />
          <span className={swatch({ kind: 'high' })} aria-hidden="true" />
          Plus
        </span>
        {has('missing') ? (
          <span>
            <span className={swatch({ kind: 'missing' })} aria-hidden="true" />
            Manquant
          </span>
        ) : null}
        {has('corrected') ? (
          <span>
            <span className={swatch({ kind: 'corrected' })} aria-hidden="true" />
            Corrigé
          </span>
        ) : null}
        {has('pending') ? (
          <span>
            <span className={swatch({ kind: 'pending' })} aria-hidden="true" />
            Non publié
          </span>
        ) : null}
      </div>
    </figure>
  )
}
