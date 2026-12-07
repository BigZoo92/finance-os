/**
 * MemoryTimeline: a time cursor over the days the Advisor memory observed something.
 * Scrubbing back hides what was learned later; the right end is "now". No autoplay: the
 * reader drives time. Native range input, so keyboard, touch and screen readers work as is.
 */
import { css } from '@finance-os/styled-system/css'
import { useId } from 'react'
import { MIN_TIMELINE_DAYS } from '@/features/advisor-graph-timeline'

const dayLabel = new Intl.DateTimeFormat('fr-FR', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
})

const root = css({ display: 'grid', gap: '0.5', mt: '1.5' })
const caption = css({ textStyle: 'microLabel', color: 'muted.foreground' })
const range = css({
  w: '44',
  maxW: 'full',
  // 44px touch target on phones, a slimmer control with a pointer.
  h: '11',
  accentColor: 'primary',
  cursor: 'pointer',
  md: { h: '6' },
})

export function memoryTimelineLabel(day: number | null): string {
  return day === null ? 'Mémoire actuelle' : `Mémoire au ${dayLabel.format(day)}`
}

export function MemoryTimeline({
  days,
  value,
  onChange,
}: {
  days: readonly number[]
  value: number | null
  onChange: (day: number | null) => void
}) {
  const id = useId()
  if (days.length < MIN_TIMELINE_DAYS) return null
  const last = days.length - 1
  const index = value === null ? last : Math.max(0, days.indexOf(value))
  const label = memoryTimelineLabel(value)

  return (
    <div className={root}>
      <label htmlFor={id} className={caption}>
        {label}
      </label>
      <input
        id={id}
        type="range"
        min={0}
        max={last}
        step={1}
        value={index}
        aria-valuetext={label}
        onChange={event => {
          const next = Number(event.target.value)
          onChange(next >= last ? null : (days[next] ?? null))
        }}
        className={range}
      />
    </div>
  )
}
