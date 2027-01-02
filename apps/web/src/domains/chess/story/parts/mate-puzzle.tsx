import type { ChessStoryMissedMate } from '@finance-os/chess/story-contract'
import { css, cx } from '@finance-os/styled-system/css'
import { useRef, useState } from 'react'
import {
  findMate,
  isDarkSquare,
  isWhite,
  moveSquares,
  parseFen,
  pieceOf,
  playMove,
  squareName,
} from '../model/board'
import {
  formatSeconds,
  frenchSan,
  opponentLabel,
  pieceName,
  type StoryCalendar,
} from '../model/format'
import { missedMateReplay } from '../model/replays'
import type { ChessStoryStore } from '../story-state'
import { bodyText, caption, displayTitle, fadeIn, pill, strong } from '../styles'
import { boardGrid, boardSquare, Piece } from './board'
import { puzzleFrame, puzzlePanel } from './puzzle-styles'
import { type SquareCell, SquareGrid } from './square-grid'

/** One missed mate to replay: pick the piece, then its square. */

const HINT_AFTER = 2

const answer = css({ fontSize: { base: '40px', md: '56px' }, lineHeight: '0.94', mb: '2' })
const row = css({ display: 'flex', flexWrap: 'wrap', gap: '2' })
const square = css({ cursor: 'pointer', _focusVisible: { zIndex: '2', outlineOffset: '-3px' } })

const OUTCOMES = {
  win: 'Tu as gagné quand même.',
  draw: 'Partie nulle.',
  loss: 'Tu as perdu la partie.',
} as const satisfies Record<ChessStoryMissedMate['outcome'], string>

const nameOf = (letter: string) => {
  const piece = pieceOf(letter)
  if (!piece) return ''
  const isFeminine = piece === 'q' || piece === 'r'
  const color = isWhite(letter) ? (isFeminine ? 'blanche' : 'blanc') : isFeminine ? 'noire' : 'noir'
  return `, ${pieceName(piece)} ${color}`
}

const squareCell = (
  letter: string,
  at: number,
  pressed: boolean,
  mark: 'picked' | true | undefined
): SquareCell => ({
  label: `${squareName(at)}${nameOf(letter)}`,
  content: <Piece letter={letter} />,
  pressed,
  attributes: { 'data-dark': isDarkSquare(at) || undefined, 'data-mark': mark },
})

export function MatePuzzle({
  puzzles,
  calendar,
  store,
}: {
  readonly puzzles: readonly ChessStoryMissedMate[]
  readonly calendar: StoryCalendar
  readonly store: ChessStoryStore
}) {
  const [index, setIndex] = useState(0)
  const [picked, setPicked] = useState<number | null>(null)
  const [misses, setMisses] = useState(0)
  const [solution, setSolution] = useState<ChessStoryMissedMate['mates'][number] | null>(null)
  const frameRef = useRef<HTMLDivElement>(null)
  const puzzle = puzzles[index]
  if (!puzzle) return null

  const start = parseFen(puzzle.fen)
  const position = solution ? playMove(start, solution.uci) : start
  const [firstMate] = puzzle.mates
  const isMine = (at: number) => {
    const letter = start[at] ?? ''
    return letter !== '' && isWhite(letter) === (puzzle.color === 'white')
  }

  const solve = (mate: ChessStoryMissedMate['mates'][number]) => {
    setSolution(mate)
    setPicked(null)
    store.set({ solved: store.get().solved + 1 })
  }
  const refuse = () => {
    setMisses(misses + 1)
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    frameRef.current?.animate(
      { translate: ['0', '-10px', '8px', '0'] },
      { duration: 350, easing: 'ease-out' }
    )
  }
  const choose = (at: number) => {
    if (solution) return
    if (isMine(at)) {
      setPicked(at)
      return
    }
    if (picked === null) return
    const mate = findMate(puzzle.mates, picked, at)
    if (mate) solve(mate)
    else refuse()
  }
  const showNext = () => {
    setIndex((index + 1) % puzzles.length)
    setSolution(null)
    setPicked(null)
    setMisses(0)
  }

  const played = solution ? moveSquares(solution.uci) : null
  const hint = misses >= HINT_AFTER && firstMate ? moveSquares(firstMate.uci).from : null
  const markOf = (at: number) => {
    if (played && (at === played.from || at === played.to)) return true
    if (at === picked) return 'picked'
    return !solution && at === hint ? true : undefined
  }
  const feedback =
    misses === 0 ? '' : misses < HINT_AFTER ? 'Pas encore.' : 'La pièce qui mate est en bronze.'

  return (
    <>
      <div
        ref={frameRef}
        className={puzzleFrame}
        data-controls=""
        data-solved={solution ? '' : undefined}
      >
        <SquareGrid
          key={puzzle.gameId + puzzle.moveNumber}
          label="Échiquier du mat oublié"
          flipped={puzzle.color === 'black'}
          start={start.findIndex((_, at) => isMine(at))}
          className={boardGrid}
          squareClassName={cx(boardSquare, square)}
          onPick={choose}
          cell={at => squareCell(position[at] ?? '', at, at === picked, markOf(at))}
        />
      </div>
      <div className={cx(caption, puzzlePanel, fadeIn)}>
        <div aria-live="polite">
          {solution ? (
            <>
              <h3 className={cx(displayTitle, answer)}>{frenchSan(solution.san)}</h3>
              <p className={bodyText}>
                Ce jour-là, tu as joué {frenchSan(puzzle.played)}
                {puzzle.clockSeconds === null
                  ? ''
                  : ` avec ${formatSeconds(puzzle.clockSeconds)} à la pendule`}
                . {OUTCOMES[puzzle.outcome]}
              </p>
            </>
          ) : (
            <p className={bodyText}>
              <b className={strong}>
                Les {puzzle.color === 'white' ? 'blancs' : 'noirs'} jouent et matent.
              </b>
              <br />
              {calendar.dayOr(puzzle.playedAt)}, coup {puzzle.moveNumber},{' '}
              {opponentLabel(puzzle.opponentRating)}. {feedback}
            </p>
          )}
        </div>
        <div className={row}>
          <button
            type="button"
            className={pill}
            onClick={() => (solution ? showNext() : firstMate && solve(firstMate))}
          >
            {solution ? 'Mat suivant' : 'Montre-moi'}
          </button>
          <button
            type="button"
            className={pill}
            onClick={() => store.set({ replay: missedMateReplay(puzzle, calendar) })}
          >
            La partie
          </button>
        </div>
      </div>
    </>
  )
}
