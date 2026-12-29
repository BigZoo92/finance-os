import type { ChessStoryDto } from '@finance-os/chess/story-contract'
import { css, cx } from '@finance-os/styled-system/css'
import { moveSquares, parseFen } from '../model/board'
import { formatCount, plural, type StoryCalendar } from '../model/format'
import { mateReplay } from '../model/replays'
import { Board } from '../parts/board'
import { MatePuzzle } from '../parts/mate-puzzle'
import { puzzleFrame, puzzlePanel } from '../parts/puzzle-styles'
import { SceneSheet, SceneTitle } from '../parts/scene-sheet'
import { atHead, atLeft, atRight, bodyText, caption, fadeIn, monument, pill } from '../styles'
import type { SectionProps } from '../use-story'

/** Mates in one left on the board, to find again. */

const marquee = css({
  left: '0',
  top: 'calc(50% - 0.4em)',
  fontSize: 'min(74svh, 46vw)',
  '[data-mode=staged] &': { color: '#fff' },
  '[data-mode=static] &': { overflow: 'hidden', maxW: '100%', fontSize: '22vw', color: '#160a07' },
})

const describeMissed = (
  { positions, lost, analysedGames }: ChessStoryDto['missedMates'],
  span: ChessStoryDto['span'],
  calendar: StoryCalendar
) => {
  if (positions === 0) {
    return `Aucun mat en un oublié sur ${plural(analysedGames, 'partie analysée', 'parties analysées')}.`
  }
  const period = span ? ` ${calendar.period(span.from, span.to)}` : ''
  const cost =
    lost === 0
      ? 'Aucune de ces parties n’a fini en défaite.'
      : `${formatCount(lost)} de ces parties ${lost > 1 ? 'ont' : 'a'} fini en défaite.`
  return `${formatCount(positions)} fois${period}, tu avais un mat en un coup sur l’échiquier et tu as joué autre chose. ${cost}`
}

/** No mate was missed: the last one given takes the board. */
function DeliveredMate({ story, calendar, store }: Omit<SectionProps, 'scene'>) {
  const examples = story.mates.given.squares.flatMap(square => square.examples)
  const example = examples.sort((a, b) => (b.playedAt ?? '').localeCompare(a.playedAt ?? ''))[0]
  if (!example) return null
  const { from, to } = moveSquares(example.move)
  return (
    <>
      <div className={puzzleFrame} data-controls="">
        <Board
          position={parseFen(example.fen)}
          flipped={example.color === 'black'}
          marks={[from, to]}
          label={`Position finale, mat au coup ${example.moves}`}
        />
      </div>
      <div className={cx(caption, atRight, puzzlePanel, fadeIn)}>
        <p className={bodyText}>
          Celui-ci, tu l’as vu. {calendar.dayOr(example.playedAt)}, coup {example.moves}.
        </p>
        <button
          type="button"
          className={pill}
          onClick={() => store.set({ replay: mateReplay(example, calendar) })}
        >
          La partie
        </button>
      </div>
    </>
  )
}

export function MissedSection({ scene, story, calendar, store }: SectionProps) {
  const { missedMates, span } = story
  const { puzzles } = missedMates
  const hasPuzzles = puzzles.length > 0
  return (
    <SceneSheet scene={scene}>
      <div
        className={cx(monument, marquee)}
        data-monument="missed"
        data-snapshot="skip"
        aria-hidden="true"
      >
        MAT EN UN
      </div>
      <div className={cx(caption, atLeft, atHead)}>
        <SceneTitle>
          {missedMates.positions > 0 ? 'Le mat que tu n’as pas vu' : 'Tu n’en as laissé aucun'}
        </SceneTitle>
        <p className={cx(bodyText, fadeIn)}>
          {describeMissed(missedMates, span, calendar)}
          {hasPuzzles ? ' À toi, maintenant.' : ''}
        </p>
      </div>
      {hasPuzzles ? (
        <MatePuzzle puzzles={puzzles} calendar={calendar} store={store} />
      ) : (
        <DeliveredMate story={story} calendar={calendar} store={store} />
      )}
    </SceneSheet>
  )
}
