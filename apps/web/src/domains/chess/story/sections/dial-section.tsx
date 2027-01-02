import type { ChessStoryScore } from '@finance-os/chess/story-contract'
import { css, cx } from '@finance-os/styled-system/css'
import { describeScore, hourDots } from '../model/dial'
import { formatPercent, plural } from '../model/format'
import { MarkSlider } from '../parts/mark-slider'
import { SceneSheet, SceneTitle } from '../parts/scene-sheet'
import {
  atFoot,
  atHead,
  atLeft,
  bodyText,
  caption,
  fadeIn,
  monument,
  screenReaderOnly,
  staticOnly,
  strong,
} from '../styles'
import { type SectionProps, useStoryValue } from '../use-story'

/** Twenty-four hours as a sundial, seven days as bars. */

const DAYS = [
  { short: 'L', name: 'Lundi' },
  { short: 'M', name: 'Mardi' },
  { short: 'M', name: 'Mercredi' },
  { short: 'J', name: 'Jeudi' },
  { short: 'V', name: 'Vendredi' },
  { short: 'S', name: 'Samedi' },
  { short: 'D', name: 'Dimanche' },
] as const
const DOT_COLUMNS = 22
const DOT_GAP = 9

const time = css({
  left: { base: '58vw', md: 'var(--gutter)' },
  top: { base: 'calc(var(--head) - 0.25rem)', md: '41svh' },
  fontSize: { base: '15.5vw', md: 'min(31svh, 19vw)' },
})
// On a phone the shadows of the blocks run under the text: it gets the plate of the week.
const detail = css({
  maxW: { base: '49vw', md: '20rem' },
  bg: { base: 'var(--paper-of-page)', md: 'transparent' },
  p: { base: '2.5', md: '0' },
})
const dots = css({ mt: '3', display: 'block', maxW: '100%', h: 'auto' })
const week = css({
  display: 'flex',
  alignItems: 'flex-end',
  gap: { base: '1', md: '7px' },
  left: { base: 'auto', md: 'calc(var(--gutter) + 22rem)' },
  right: { base: 'var(--gutter)', md: 'auto' },
  px: { base: '9px', md: '14px' },
  pt: '62px',
  pb: '2.5',
  bg: '#cdb4ff',
  fontSize: { base: '11px', md: '13px' },
  fontWeight: '600',
  textAlign: 'center',
  '& > p': {
    position: 'absolute',
    left: { base: '9px', md: '14px' },
    right: '9px',
    top: '10px',
    textAlign: 'left',
    fontWeight: '500',
    lineHeight: '1.3',
  },
  '& > div': { w: { base: '13px', md: '24px' } },
  '& i': { display: 'block', bg: 'var(--ink)', mt: '1', mb: '1.5' },
  '& [data-best] i': { bg: '#fff' },
  '[data-mode=static] &': { position: 'relative!', inset: 'auto!', w: 'fit-content' },
})

const describeHour = (hour: number, score: ChessStoryScore) =>
  score.games === 0
    ? `Aucune partie commencée entre ${hour}\u00a0h et ${(hour + 1) % 24}\u00a0h.`
    : `${plural(score.games, 'partie commencée', 'parties commencées')} entre ${hour}\u00a0h et ${(hour + 1) % 24}\u00a0h. ${describeScore(score)}`

function HourDots({ score }: { readonly score: ChessStoryScore }) {
  const { total, filled, gamesPerDot } = hourDots(score)
  if (total === 0) return null
  return (
    <>
      <svg
        className={dots}
        width={DOT_COLUMNS * DOT_GAP}
        viewBox={`0 0 ${DOT_COLUMNS * DOT_GAP} ${Math.ceil(total / DOT_COLUMNS) * DOT_GAP}`}
        aria-hidden="true"
      >
        {Array.from({ length: total }, (_, index) => (
          <circle
            key={index}
            cx={(index % DOT_COLUMNS) * DOT_GAP + 4}
            cy={Math.floor(index / DOT_COLUMNS) * DOT_GAP + 4}
            r={3}
            fill={index < filled ? '#160a07' : 'none'}
            stroke={index < filled ? 'none' : '#160a07'}
            strokeWidth={1.2}
          />
        ))}
      </svg>
      {gamesPerDot > 1 && <p>Un rond pour {gamesPerDot} parties.</p>}
    </>
  )
}

function WeekBars({ weekdays }: { readonly weekdays: readonly ChessStoryScore[] }) {
  const busiest = Math.max(1, ...weekdays.map(day => day.games))
  const best = weekdays.reduce(
    (top, day, index) => ((day.score ?? -1) > (weekdays[top]?.score ?? -1) ? index : top),
    0
  )
  return (
    <div
      role="img"
      aria-label={`Points par jour. ${DAYS.map(({ name }, index) => {
        const day = weekdays[index]
        return `${name} ${day?.score == null ? 'aucune partie' : `${formatPercent(day.score)} sur ${plural(day.games, 'partie')}`}`
      }).join(', ')}.`}
      className={cx(caption, atFoot, week, fadeIn)}
    >
      <p>
        Points en %,
        <br />
        barre en parties
      </p>
      {DAYS.map(({ short, name }, index) => {
        const day = weekdays[index]
        return (
          <div key={name} data-best={index === best || undefined}>
            {day?.score == null ? '' : Math.round(day.score * 100)}
            <i style={{ height: `${Math.round(((day?.games ?? 0) / busiest) * 92)}px` }} />
            {short}
          </div>
        )
      })}
    </div>
  )
}

const clockFace = css({ w: 'full', maxW: '40rem', h: 'auto' })

/** The dial laid flat, for the static page. */
function HourBars({ hours }: { readonly hours: readonly ChessStoryScore[] }) {
  const busiest = Math.max(1, ...hours.map(hour => hour.games))
  return (
    <svg viewBox="0 0 480 150" className={cx(staticOnly, clockFace)} aria-hidden="true">
      {hours.map(({ games }, hour) => {
        const height = 2 + (games / busiest) * 120
        return (
          <g key={hour}>
            <rect x={hour * 20 + 2} y={126 - height} width={16} height={height} fill="#160a07" />
            {hour % 6 === 0 && (
              <text x={hour * 20 + 2} y={144} fontSize={12} fontWeight={600} fill="#160a07">
                {hour} h
              </text>
            )}
          </g>
        )
      })}
    </svg>
  )
}

export function DialSection({ scene, story, store }: SectionProps) {
  const hour = useStoryValue(store, 'hour')
  const score = story.hours[hour]
  if (!score) return null
  return (
    <SceneSheet scene={scene}>
      <div className={cx(caption, atLeft, atHead)}>
        <SceneTitle>Le cadran</SceneTitle>
        <p className={cx(bodyText, fadeIn)}>
          Un bloc par heure, haut comme le nombre de parties. Fais tourner le soleil : l’ombre du
          roi désigne l’heure.
        </p>
      </div>
      <div
        className={cx(monument, time)}
        data-monument="dial"
        data-snapshot="skip"
        aria-hidden="true"
      >
        {hour}&nbsp;h
      </div>
      <HourBars hours={story.hours} />
      <div className={cx(caption, atLeft, atFoot, detail, fadeIn)}>
        <p className={bodyText}>
          {score.games === 0 ? (
            <>
              <b className={strong}>Aucune partie.</b> Tu dors, parfois.
            </>
          ) : (
            <>
              <b className={strong}>{plural(score.games, 'partie')}</b>{' '}
              {score.games > 1 ? 'commencées' : 'commencée'} entre {hour}&nbsp;h et{' '}
              {(hour + 1) % 24}&nbsp;h. {describeScore(score)}
            </>
          )}
        </p>
        <HourDots score={score} />
      </div>
      <WeekBars weekdays={story.weekdays} />
      <MarkSlider
        label="Heure du cadran"
        count={24}
        value={hour}
        text={describeHour(hour, score)}
        onPick={hourPick => store.set({ hourPick })}
      />
      <ol className={screenReaderOnly} data-snapshot="skip" aria-label="Parties par heure">
        {story.hours.map((item, index) =>
          item.games === 0 ? null : <li key={index}>{describeHour(index, item)}</li>
        )}
      </ol>
    </SceneSheet>
  )
}
