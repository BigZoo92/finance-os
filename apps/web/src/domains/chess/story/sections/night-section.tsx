import type { ChessStoryGame } from '@finance-os/chess/story-contract'
import { css, cx } from '@finance-os/styled-system/css'
import {
  ENDING_LABELS,
  formatCount,
  OUTCOME_LABELS,
  opponentLabel,
  type StoryCalendar,
} from '../model/format'
import { sessionReplay } from '../model/replays'
import { isNightSession } from '../model/scenes'
import { SceneSheet, SceneTitle } from '../parts/scene-sheet'
import { Sparkline } from '../parts/sparkline'
import {
  atFoot,
  atLeft,
  atRight,
  bodyText,
  caption,
  fadeIn,
  figure,
  pill,
  screenReaderOnly,
} from '../styles'
import { type SectionProps, useStoryValue } from '../use-story'

/** The longest session, one pawn per game. */

const text = css({
  bottom: { base: 'auto', md: 'var(--foot)' },
  top: { base: 'var(--head)', md: 'auto' },
})
const curve = css({
  left: { base: 'var(--gutter)', md: '33vw' },
  right: { md: '25vw' },
  w: { base: '52vw', md: '42vw' },
  maxW: 'none',
  h: { base: '10svh', md: '12svh' },
  bottom: 'calc(var(--foot) + 1rem)',
  '[data-mode=static] &': { h: '8rem' },
})
const counter = css({ textAlign: 'right', maxW: { base: '36vw', md: '15rem' } })
const counterFigure = css({
  fontSize: { base: '64px', md: 'clamp(64px, 9vw, 148px)' },
  mb: '0.12em',
})
const replayButton = css({ mt: '3' })

export const describeSessionGame = (game: ChessStoryGame, calendar: StoryCalendar) =>
  `${OUTCOME_LABELS[game.outcome]}, ${game.playedAt ? `${calendar.clock(game.playedAt)}, ` : ''}${opponentLabel(game.opponentRating)}. ${game.opening}, ${game.moves} coups, ${ENDING_LABELS[game.ending]}.`

const sessionHours = (games: readonly ChessStoryGame[], calendar: StoryCalendar) => {
  const start = games[0]?.playedAt
  const end = games.at(-1)?.playedAt
  if (!start || !end) return ''
  return `Du ${calendar.weekday(start)}, ${calendar.clock(start)}, jusqu’à ${calendar.clock(end)}. `
}

export function NightSection({ scene, story, calendar, store }: SectionProps) {
  const index = useStoryValue(store, 'sessionGame')
  const games = story.longestSession
  const game = games[index] ?? games[0]
  const hasDraw = games.some(({ outcome }) => outcome === 'draw')
  const open = (at: number) => store.set({ replay: sessionReplay(story, at, calendar) })
  return (
    <SceneSheet scene={scene}>
      <div data-quiet="" className={cx(caption, atLeft, text)}>
        <SceneTitle>
          {`${isNightSession(story) ? 'La nuit' : 'La session'} des ${games.length} parties`}
        </SceneTitle>
        <p className={cx(bodyText, fadeIn)}>
          {sessionHours(games, calendar)}
          {hasDraw ? 'Pion debout, victoire ou nulle.' : 'Pion debout, victoire.'} Pion couché,
          défaite. Choisis un pion pour rejouer la partie.
        </p>
      </div>
      <div className={cx(caption, curve)}>
        <Sparkline
          games={games}
          current={index}
          describe={at => {
            const picked = games[at]
            return picked
              ? `Partie ${at + 1} sur ${games.length}. ${describeSessionGame(picked, calendar)}`
              : ''
          }}
          onPick={sessionPick => store.set({ sessionPick })}
          onOpen={open}
        />
      </div>
      <div className={cx(caption, atRight, atFoot, counter)}>
        <b className={cx(figure, counterFigure)}>{index + 1}</b>
        {game?.playedAt ? calendar.clock(game.playedAt) : ''}
        {game?.rating ? `, ${formatCount(game.rating)}\u00a0Elo` : ''}
        <br />
        <button type="button" className={cx(pill, replayButton)} onClick={() => open(index)}>
          Rejouer
        </button>
      </div>
      <ol className={screenReaderOnly} data-snapshot="skip" aria-label="Parties de la session">
        {games.map(item => (
          <li key={item.gameId}>{describeSessionGame(item, calendar)}</li>
        ))}
      </ol>
    </SceneSheet>
  )
}
