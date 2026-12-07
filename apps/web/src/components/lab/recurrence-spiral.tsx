/**
 * RecurrenceSpiral — Creative Lab visualization of daily cash flows on a calendar spiral.
 *
 * One turn is one month (or one week). Each day sits on the spiral track; money in is a
 * radial tick pointing outward, money out points inward, so polarity never depends on
 * color alone (the positive/negative pair is too close for deuteranopia). Tick length is
 * proportional to the square root of the amount, so area reads as magnitude. Recurring
 * flows line up as spokes.
 *
 * Accessibility: the SVG is `role="img"` with a title and description; arrow keys move
 * the highlighted day when the chart has focus; the page shows the same data as a table.
 */
import { css } from '@finance-os/styled-system/css'
import { token } from '@finance-os/styled-system/tokens'
import { type KeyboardEvent, useId, useMemo, useState } from 'react'
import {
  type CyclePeriod,
  type DailyFlow,
  polar,
  spiralLayout,
} from '@/features/lab/recurrence-spiral'
import { formatMoney } from '@/lib/format'

const SIZE = 600
const CENTER = SIZE / 2
const INNER = 64
const OUTER = 272

const IN_COLOR = token('colors.positive')
const OUT_COLOR = token('colors.negative')
const TRACK_COLOR = token('colors.border')
const LABEL_COLOR = token('colors.muted.foreground')
const SPOKE_COLOR = token('colors.primary')

const WEEKDAYS = ['L', 'M', 'M', 'J', 'V', 'S', 'D']
const MONTH_TICKS = [1, 8, 15, 22]

const frame = css({ position: 'relative', w: 'full', maxW: '640px', mx: 'auto', aspectRatio: '1' })
const focusRing = css({
  outline: 'none',
  rounded: 'md',
  _focusVisible: { outline: '2px solid', outlineColor: 'ring', outlineOffset: '4px' },
})
// Hover eases the emphasis; keyboard stepping and reduced motion change it instantly.
const eased = (property: string) =>
  css({
    transitionProperty: property,
    transitionDuration: 'fast',
    transitionTimingFunction: 'outQuart',
    _motionReduce: { transition: 'none' },
    '[data-input=keyboard] &': { transition: 'none' },
  })
const tick = eased('stroke-width')
const dayGroup = eased('opacity')
const tooltip = css({
  position: 'absolute',
  pointerEvents: 'none',
  transform: 'translate(-50%, calc(-100% - 12px))',
  bg: 'popover',
  color: 'popover.foreground',
  borderWidth: '1px',
  borderColor: 'border',
  rounded: 'md',
  px: '3',
  py: '2',
  textStyle: 'xs',
  whiteSpace: 'nowrap',
  shadow: 'md',
})

const formatDay = (date: string) =>
  new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(
    new Date(`${date}T00:00:00Z`)
  )

export interface RecurrenceSpiralProps {
  flows: readonly DailyFlow[]
  period: CyclePeriod
  /** Days of the cycle the headline names (day of month, or weekday 0 = Monday): drawn as spokes. */
  recurringSlots?: readonly number[]
}

export function RecurrenceSpiral({ flows, period, recurringSlots = [] }: RecurrenceSpiralProps) {
  const titleId = useId()
  const descId = useId()
  const [active, setActive] = useState<number | null>(null)
  const [input, setInput] = useState<'pointer' | 'keyboard'>('pointer')

  const { marks, gap, scale } = useMemo(() => {
    const probe = spiralLayout(flows, period, { inner: 0, gap: 1 })
    const turns = Math.max(1, (probe.at(-1)?.turn ?? 0) + 1)
    const turnGap = (OUTER - INNER) / turns
    const peak = Math.max(1, ...flows.map(f => Math.max(f.inflow, f.outflow)))
    // Longest tick stays inside half a turn so neighbouring turns never collide.
    const unit = (turnGap * 0.46) / Math.sqrt(peak)
    return {
      marks: spiralLayout(flows, period, { inner: INNER, gap: turnGap }),
      gap: turnGap,
      scale: (amount: number) => Math.sqrt(amount) * unit,
    }
  }, [flows, period])

  const track = marks
    .map(mark => {
      const { x, y } = polar(mark.angle, mark.radius)
      return `${(CENTER + x).toFixed(1)},${(CENTER + y).toFixed(1)}`
    })
    .join(' ')

  const ray = (angle: number, from: number, to: number) => {
    const a = polar(angle, from)
    const b = polar(angle, to)
    return { x1: CENTER + a.x, y1: CENTER + a.y, x2: CENTER + b.x, y2: CENTER + b.y }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!marks.length) return
    setInput('keyboard')
    const step =
      event.key === 'ArrowRight' || event.key === 'ArrowUp'
        ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowDown'
          ? -1
          : 0
    if (event.key === 'Escape') return setActive(null)
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      return setActive(event.key === 'Home' ? 0 : marks.length - 1)
    }
    if (!step) return
    event.preventDefault()
    setActive(current => {
      const start = current ?? (step > 0 ? -1 : marks.length)
      return Math.min(marks.length - 1, Math.max(0, start + step))
    })
  }

  const activeMark = active === null ? undefined : marks[active]
  const activePoint = activeMark ? polar(activeMark.angle, activeMark.radius) : null
  const slotLabels =
    period === 'week'
      ? WEEKDAYS.map((label, index) => ({ label, angle: (index / 7) * 2 * Math.PI }))
      : MONTH_TICKS.map(day => ({ label: String(day), angle: ((day - 1) / 31) * 2 * Math.PI }))

  return (
    <div className={frame}>
      <div
        tabIndex={0}
        role="slider"
        aria-label="Spirale des flux, flèches pour parcourir les jours"
        // 0 means no day selected, matching the value text below.
        aria-valuemin={0}
        aria-valuemax={Math.max(1, marks.length)}
        aria-describedby={descId}
        aria-valuenow={active === null ? 0 : active + 1}
        aria-valuetext={
          activeMark
            ? `${formatDay(activeMark.date)}, entrées ${formatMoney(activeMark.inflow)}, sorties ${formatMoney(activeMark.outflow)}`
            : 'Aucun jour sélectionné'
        }
        className={focusRing}
        data-input={input}
        onKeyDown={onKeyDown}
        onBlur={() => setActive(null)}
      >
        <svg
          viewBox={`0 0 ${SIZE} ${SIZE}`}
          role="img"
          aria-labelledby={`${titleId} ${descId}`}
          width="100%"
        >
          <title id={titleId}>Rythme des flux</title>
          <desc id={descId}>
            {`${marks.length} jours sur une spirale où un tour vaut ${period === 'month' ? 'un mois' : 'une semaine'}. Les entrées pointent vers l'extérieur, les sorties vers l'intérieur.`}
          </desc>
          {slotLabels.map(({ label, angle }) => {
            const { x, y } = polar(angle, OUTER + 18)
            return (
              <text
                key={`${label}-${angle}`}
                x={CENTER + x}
                y={CENTER + y}
                fill={LABEL_COLOR}
                fontSize="17"
                textAnchor="middle"
                dominantBaseline="middle"
              >
                {label}
              </text>
            )
          })}
          {/* The headline's recurring days, drawn: a hairline spoke per day, behind the ticks. */}
          {recurringSlots.map(slot => {
            const angle =
              period === 'week' ? (slot / 7) * 2 * Math.PI : ((slot - 1) / 31) * 2 * Math.PI
            const end = polar(angle, OUTER + 2)
            return (
              <g key={`spoke-${slot}`} aria-hidden="true">
                <line
                  {...ray(angle, INNER - 12, OUTER + 2)}
                  stroke={SPOKE_COLOR}
                  strokeWidth={1}
                  strokeOpacity={0.45}
                  strokeDasharray="2 5"
                />
                <circle cx={CENTER + end.x} cy={CENTER + end.y} r={3} fill={SPOKE_COLOR} />
              </g>
            )
          })}
          <polyline points={track} fill="none" stroke={TRACK_COLOR} strokeWidth={1} />
          {marks.map((mark, index) => {
            const emphasis = active === index
            const dim = active !== null && !emphasis
            return (
              <g key={mark.date} opacity={dim ? 0.45 : 1} className={dayGroup}>
                {mark.inflow > 0 ? (
                  <line
                    {...ray(mark.angle, mark.radius, mark.radius + scale(mark.inflow))}
                    stroke={IN_COLOR}
                    strokeWidth={emphasis ? 4 : 2.5}
                    strokeLinecap="round"
                    className={tick}
                  />
                ) : null}
                {mark.outflow > 0 ? (
                  <line
                    {...ray(mark.angle, mark.radius, mark.radius - scale(mark.outflow))}
                    stroke={OUT_COLOR}
                    strokeWidth={emphasis ? 4 : 2.5}
                    strokeLinecap="round"
                    className={tick}
                  />
                ) : null}
                <line
                  {...ray(mark.angle, mark.radius - gap / 2, mark.radius + gap / 2)}
                  stroke="transparent"
                  strokeWidth={24}
                  pointerEvents="stroke"
                  onPointerDown={() => {
                    setInput('pointer')
                    setActive(index)
                  }}
                  onPointerEnter={event => {
                    if (event.pointerType !== 'mouse') return
                    setInput('pointer')
                    setActive(index)
                  }}
                  onPointerLeave={event => {
                    // A finger lift fires pointerleave: touch keeps the day until the next tap or blur.
                    if (event.pointerType === 'mouse') setActive(null)
                  }}
                />
              </g>
            )
          })}
        </svg>
      </div>
      {activeMark && activePoint ? (
        <div
          className={tooltip}
          aria-hidden="true"
          style={{
            // Clamped so the label never runs past a phone screen edge.
            left: `${Math.min(86, Math.max(14, ((CENTER + activePoint.x) / SIZE) * 100))}%`,
            top: `${((CENTER + activePoint.y) / SIZE) * 100}%`,
          }}
        >
          <div className={css({ fontWeight: 'medium' })}>{formatDay(activeMark.date)}</div>
          <div className="font-financial">Entrées : {formatMoney(activeMark.inflow)}</div>
          <div className="font-financial">Sorties : {formatMoney(activeMark.outflow)}</div>
        </div>
      ) : null}
    </div>
  )
}
