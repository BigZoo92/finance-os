import { css, cx } from '@finance-os/styled-system/css'
import type { DotRow, RankedRow, WeekdayBar } from '../content/board'
import { type GameMark, presenceHeight } from '../content/games'
import type { Champion } from '../kit'
import { LILAC } from '../palette'
import { MAX_LEVEL } from '../stats'
import { ReadAloud } from './parts'
import { focusRing, live } from './styles'

/** Bars and rows of the board. Every mark says its figure to a screen reader and to the plate. */

const chart = css({
  display: 'flex',
  alignItems: 'flex-end',
  gap: '3px',
  h: '11.5svh',
  borderBottom: '1.5px solid #0b0a0c',
  '@media (max-aspect-ratio: 4/5)': { h: '6svh', gap: '2px' },
})
const slot = css({ flex: '1', h: 'full', display: 'flex', alignItems: 'flex-end' })
const bar = css({
  display: 'block',
  w: 'full',
  h: 'full',
  bg: '#0b0a0c',
  transformOrigin: '50% 100%',
  transitionProperty: 'transform',
  transitionDuration: 'signature',
  transitionTimingFunction: 'outExpo',
})

/** The last games, oldest first: height for takedowns, color for a victory. */
export function RecentGames({
  games,
  color = LILAC,
}: {
  readonly games: readonly GameMark[]
  readonly color?: string | undefined
}) {
  return (
    <ol className={cx(chart, live)}>
      {games.map(({ id, win, takedowns, label }) => (
        <li key={id} className={slot} data-tip={label}>
          <span
            className={bar}
            style={{
              transform: `scaleY(${presenceHeight(takedowns) / 100})`,
              ...(win ? { backgroundColor: color } : {}),
            }}
          />
          <ReadAloud>{label}</ReadAloud>
        </li>
      ))}
    </ol>
  )
}

const weekday = css({ position: 'relative', display: 'block', w: 'full', bg: '#0b0a0c' })
const weekdayWon = css({
  position: 'absolute',
  insetX: '0',
  bottom: '0',
  display: 'block',
  bg: '#c18cf6',
})

export function Weekdays({ days }: { readonly days: readonly WeekdayBar[] }) {
  return (
    <ol className={cx(chart, live)}>
      {days.map(({ key, height, won, label }) => (
        <li key={key} className={slot} data-tip={label}>
          <span className={weekday} style={{ height: `${height}%` }}>
            <span className={weekdayWon} style={{ height: `${won}%` }} />
          </span>
          <ReadAloud>{label}</ReadAloud>
        </li>
      ))}
    </ol>
  )
}

const levels = css({
  position: 'relative',
  cursor: 'ew-resize',
  '&:has(:focus-visible)': { outline: '2.5px solid currentColor', outlineOffset: '3px' },
})
/** The native slider lies over the bars: its thumb is as wide as one of them. */
const levelInput = css({
  position: 'absolute',
  inset: '0',
  w: 'full',
  h: 'full',
  m: '0',
  opacity: '0',
  cursor: 'ew-resize',
  touchAction: 'pan-y',
  appearance: 'none',
  '&::-webkit-slider-thumb': { appearance: 'none', w: 'calc(100% / 18)', h: 'full' },
})
const LEVELS = Array.from({ length: MAX_LEVEL }, (_, index) => index + 1)

export function LevelSlider({
  champion,
  level,
  onChange,
  className,
}: {
  readonly champion: Champion
  readonly level: number
  readonly onChange: (level: number) => void
  readonly className?: string
}) {
  const most = champion.healthAt(MAX_LEVEL)
  return (
    <div className={cx(levels, live, className)} data-control="">
      <div className={chart} aria-hidden="true">
        {LEVELS.map(step => (
          <span key={step} className={slot}>
            <span
              className={bar}
              style={{
                transform: `scaleY(${champion.healthAt(step) / most})`,
                backgroundColor:
                  step === level ? '#0b0a0c' : step < level ? champion.tone.accent : '#d9d4e2',
              }}
            />
          </span>
        ))}
      </div>
      <input
        type="range"
        min={1}
        max={MAX_LEVEL}
        value={level}
        aria-label={`Niveau de ${champion.name}`}
        onChange={event => onChange(event.currentTarget.valueAsNumber)}
        className={cx(levelInput, focusRing)}
      />
    </div>
  )
}

const rankedRow = css({
  display: 'grid',
  gridTemplateColumns: '1.1rem 1fr auto',
  alignItems: 'center',
  gap: '8px',
  mt: '4px',
  fontSize: '14px',
  lineHeight: '1.42',
  fontWeight: '700',
})
const rank = css({ color: '#3a383e' })
const rankTrack = css({ position: 'relative', h: '25px' })
const rankFill = css({
  position: 'absolute',
  inset: '0',
  clipPath: 'polygon(0 0, 100% 0, 100% 60%, calc(100% - 7px) 100%, 0 100%)',
})
const rankName = css({ position: 'absolute', top: '3px', whiteSpace: 'nowrap' })
const figure = css({ fontVariantNumeric: 'tabular-nums' })
/** Shorter bars print their name beside them. */
const NAME_FITS = 38

export function RankedRows({
  rows,
  className,
}: {
  readonly rows: readonly RankedRow[]
  readonly className?: string
}) {
  return (
    <ol className={className}>
      {rows.map(({ key, name, value, width, tone }, index) => {
        const isInside = width > NAME_FITS
        return (
          <li key={key} className={rankedRow}>
            <span className={rank} aria-hidden="true">
              {index + 1}
            </span>
            <span className={rankTrack}>
              <span
                className={rankFill}
                style={{ right: `${100 - width}%`, backgroundColor: tone.accent }}
              />
              <span
                className={rankName}
                style={
                  isInside ? { left: '10px', color: tone.ink } : { left: `calc(${width}% + 8px)` }
                }
              >
                {name}
              </span>
            </span>
            <span className={figure}>{value}</span>
          </li>
        )
      })}
    </ol>
  )
}

const dotRow = css({
  display: 'grid',
  gridTemplateColumns: '6.4rem 1fr auto',
  alignItems: 'center',
  fontSize: '14px',
  lineHeight: '1.55',
  fontWeight: '700',
})
const dots = css({ display: 'flex', gap: '4px' })
const dot = css({
  w: '7px',
  h: '7px',
  bg: '#0b0a0c26',
  // An octagon, round at this size, that the page turn can photograph.
  clipPath: 'polygon(30% 0, 70% 0, 100% 30%, 100% 70%, 70% 100%, 30% 100%, 0 70%, 0 30%)',
  '&[data-filled]': { bg: '#2c0636' },
})

export function DotRows({ rows }: { readonly rows: readonly DotRow[] }) {
  return (
    <ul>
      {rows.map(({ key, name, filled, total, value }) => (
        <li key={key} className={dotRow}>
          <span>{name}</span>
          <span className={dots} aria-hidden="true">
            {Array.from({ length: total }, (_, index) => (
              <span
                key={`${key}-${index}`}
                className={dot}
                {...(index < filled ? { 'data-filled': '' } : {})}
              />
            ))}
          </span>
          <span className={figure}>{value}</span>
        </li>
      ))}
    </ul>
  )
}
