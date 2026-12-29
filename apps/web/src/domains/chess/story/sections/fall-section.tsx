import type { ChessStoryDto } from '@finance-os/chess/story-contract'
import { css, cx } from '@finance-os/styled-system/css'
import type { CSSProperties } from 'react'
import {
  capitalize,
  ENDING_LABELS,
  numberWord,
  type StoryCalendar,
  timeClassGames,
} from '../model/format'
import { SceneSheet, SceneTitle } from '../parts/scene-sheet'
import {
  atFoot,
  atHead,
  atLeft,
  bodyText,
  caption,
  fadeIn,
  monument,
  phoneStrip,
  staticOnly,
} from '../styles'
import { type SectionProps, useStoryValue } from '../use-story'

/** The run of defeats that leads to the lowest rating, one hammer blow each. */

const BAR_HEIGHT = 168

const number = css({
  left: { base: '62%' },
  top: '50%',
  fontSize: { base: 'calc(200vw / max(3, var(--digits)))', md: 'min(108svh, 54vw)' },
  transform: 'translate(-50%, -47%)',
  '[data-mode=staged] &': { color: 'transparent' },
})
const bars = css({ display: 'flex', alignItems: 'flex-end', gap: { base: '1.5', md: '2.5' } })
const barsPlace = css({ maxW: 'none' })
const bar = css({
  w: { base: '12.2vw', md: '62px' },
  maxW: '62px',
  fontSize: { base: '12px', md: '13px' },
  lineHeight: '1.25',
  fontWeight: '600',
  '& > i': {
    display: 'block',
    h: { base: 'calc(var(--height) * 0.6)', md: 'var(--height)' },
    mb: '1.5',
    bg: 'var(--ink)',
    transform: 'scaleY(0)',
    transformOrigin: '0 100%',
    transitionProperty: 'transform',
    transitionDuration: 'signature',
    transitionTimingFunction: 'outExpo',
  },
  // On a phone the shards pile up behind the labels, and « au temps » takes one more line.
  '& > span': {
    display: 'block',
    minH: { base: '3lh', md: 'auto' },
    bg: { base: 'var(--paper-of-page)', md: 'transparent' },
  },
  '&[data-struck] > i': { transform: 'none' },
  '[data-mode=static] &': { '& > i': { transform: 'none' } },
  _motionReduce: { '& > i': { transitionDuration: 'fast' } },
})

const describeFall = (
  fall: NonNullable<ChessStoryDto['fall']>,
  rating: ChessStoryDto['rating'],
  calendar: StoryCalendar
) => {
  const dates = calendar.days(fall.games.flatMap(game => (game.playedAt ? [game.playedAt] : [])))
  const count = numberWord(fall.games.length)
  const games = timeClassGames(rating?.timeClass ?? '')
  const isOpening = fall.games.every((game, index) => rating?.gameIds[index] === game.gameId)
  const run = isOpening ? `tes ${count} premières ${games}` : `${count} ${games} d’affilée`
  return `${dates ? `${dates}, tu` : 'Tu'} perds ${run}. Chaque coup de marteau en est une.`
}

export function FallSection({ scene, story, calendar, store }: SectionProps) {
  const blows = useStoryValue(store, 'blows')
  const { fall, rating } = story
  if (!fall) return null
  const highest = Math.max(1, ...fall.games.map(game => game.rating ?? 0))
  const title = `${capitalize(numberWord(fall.games.length))} coups pour tomber à ${fall.low}`
  return (
    <SceneSheet scene={scene}>
      <div className={cx(caption, atLeft, atHead)} data-quiet="">
        <SceneTitle>{title}</SceneTitle>
        <p className={cx(bodyText, phoneStrip, fadeIn)}>{describeFall(fall, rating, calendar)}</p>
      </div>
      <div
        className={cx(monument, number)}
        data-monument="fall"
        style={{ '--digits': String(fall.low).length } as CSSProperties}
        data-snapshot="skip"
        aria-hidden="true"
      >
        {fall.low}
      </div>
      <ol
        className={cx(caption, atLeft, atFoot, barsPlace, bars)}
        data-quiet=""
        aria-label="Ton Elo après chaque défaite"
      >
        {fall.games.map((game, index) => (
          <li
            key={game.gameId}
            className={bar}
            data-struck={index < blows || undefined}
            style={
              { '--height': `${((game.rating ?? 0) / highest) * BAR_HEIGHT}px` } as CSSProperties
            }
          >
            <i />
            <span>
              {game.rating ?? 'Elo inconnu'}
              <br />
              {ENDING_LABELS[game.ending]}
            </span>
          </li>
        ))}
      </ol>
      <p className={cx(staticOnly, bodyText)}>Le roi s’est brisé au dernier coup.</p>
    </SceneSheet>
  )
}
