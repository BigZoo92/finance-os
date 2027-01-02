import type {
  ChessAnalysisRecord,
  ChessGameRecord,
  EngineLine,
  EngineScore,
  PieceChar,
  PositionAnalysisRecord,
  PositionFeatures,
  Side,
  Termination,
} from './contracts/records'
import { chessComGameId } from './game-id'
import { identifyOpening } from './openings-book'
import { cappedCp, expectedScore, forSide, isMate } from './score'

/**
 * Per-move metrics, methodology "Précision CHESS LAB" (our own, not Chess.com's):
 * - ES = expected score on the shared logistic curve, from the mover's side.
 * - ES loss = max(0, ES before the move − ES after it), fast-pass evaluations only so
 *   every move is measured with the same budget.
 * - Move accuracy = 100 × exp(−5 × ES loss).
 * - Centipawn loss uses evaluations capped at ±1000 cp (mates mapped to the cap).
 * - Classes: best (engine first choice), excellent < 0.02, good < 0.05,
 *   inaccuracy < 0.10, mistake < 0.20, blunder ≥ 0.20, forced (single legal move).
 */
export const ACCURACY_DECAY = 5

export type MoveClass =
  | 'forced'
  | 'best'
  | 'excellent'
  | 'good'
  | 'inaccuracy'
  | 'mistake'
  | 'blunder'

export const MOVE_CLASS_ORDER: readonly MoveClass[] = [
  'forced',
  'best',
  'excellent',
  'good',
  'inaccuracy',
  'mistake',
  'blunder',
]

export const classifyLoss = (loss: number): Exclude<MoveClass, 'forced' | 'best'> => {
  if (loss < 0.02) return 'excellent'
  if (loss < 0.05) return 'good'
  if (loss < 0.1) return 'inaccuracy'
  if (loss < 0.2) return 'mistake'
  return 'blunder'
}

export const moveAccuracy = (loss: number) => 100 * Math.exp(-ACCURACY_DECAY * Math.max(0, loss))

export type TimeClass = 'bullet' | 'blitz' | 'rapid' | 'classical' | 'daily' | 'unknown'
export type Outcome = 'win' | 'loss' | 'draw' | 'unknown'

export interface MoveView {
  readonly ply: number
  readonly color: Side
  readonly isPlayer: boolean
  readonly san: string
  readonly uci: string
  readonly from: string
  readonly to: string
  readonly piece: PieceChar
  readonly capture: PieceChar | null
  readonly check: boolean
  readonly castle: 'short' | 'long' | null
  readonly promotion: string | null
  readonly fenBefore: string
  readonly fen: string
  readonly positionKey: string
  readonly clockMs: number | null
  /** Thinking time derived from consecutive clocks and the increment; null when unknown. */
  readonly spentMs: number | null
  /** White-perspective evaluation before / after the move (fast pass). */
  readonly evalBefore: EngineScore | null
  readonly evalAfter: EngineScore | null
  readonly esBefore: number | null
  readonly esAfter: number | null
  readonly esLoss: number | null
  readonly cpLoss: number | null
  readonly accuracy: number | null
  readonly moveClass: MoveClass | null
  readonly bestUci: string | null
  readonly bestSan: string | null
  /** Fast-pass principal variation from the position before the move, in SAN. */
  readonly bestLineSan: readonly string[]
  /** The mover had a forced mate before the move and no longer has one. */
  readonly missedMate: boolean
  /** Mistake or blunder where the engine's first choice was a capture or a check. */
  readonly missedTactic: boolean
  /** Deep-pass alternatives at the position before the move (Multiverse). */
  readonly alternatives: readonly EngineLine[]
  readonly features: PositionFeatures | null
  readonly featuresBefore: PositionFeatures | null
}

export interface ChessGameView {
  readonly id: string
  readonly index: number
  readonly source: 'showcase' | 'chesscom' | 'unknown'
  readonly playedAt: string | null
  readonly date: string | null
  readonly hourUtc: number | null
  readonly weekday: number | null
  readonly playerColor: Side
  readonly player: string
  readonly opponent: string
  readonly playerRating: number | null
  readonly opponentRating: number | null
  readonly outcome: Outcome
  readonly result: string
  readonly termination: Termination
  readonly terminationText: string | null
  readonly timeClass: TimeClass
  readonly baseSeconds: number | null
  readonly incrementSeconds: number | null
  readonly opening: { readonly name: string; readonly family: string; readonly key: string }
  readonly moves: readonly MoveView[]
  readonly analysis: {
    readonly engine: string | null
    /** Fraction of positions with a fast-pass evaluation. */
    readonly coverage: number
  }
  readonly initialFen: string
  readonly finalFen: string
}

const toNumber = (value: string | undefined): number | null => {
  if (value === undefined || value.trim() === '' || value === '?') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

export const timeClassOf = (game: Pick<ChessGameRecord, 'timeControl'>): TimeClass => {
  const tc = game.timeControl
  if (!tc) return 'unknown'
  if (tc.secondsPerMove !== null) return 'daily'
  if (tc.baseSeconds === null) return 'unknown'
  // Estimated duration for 40 moves, the convention most platforms use.
  const estimate = tc.baseSeconds + 40 * (tc.incrementSeconds ?? 0)
  if (estimate < 180) return 'bullet'
  if (estimate < 600) return 'blitz'
  if (estimate < 3600) return 'rapid'
  return 'classical'
}

const playedAtOf = (tags: Readonly<Record<string, string>>): string | null => {
  const date = tags.UTCDate ?? tags.Date
  const time = tags.UTCTime ?? tags.StartTime
  if (!date || !/^\d{4}\.\d{2}\.\d{2}$/.test(date)) return null
  const iso = date.replaceAll('.', '-')
  if (!time || !/^\d{2}:\d{2}:\d{2}$/.test(time)) return `${iso}T00:00:00Z`
  return `${iso}T${time}Z`
}

const outcomeOf = (result: string, side: Side): Outcome => {
  if (result === '1/2-1/2') return 'draw'
  if (result === '1-0') return side === 'white' ? 'win' : 'loss'
  if (result === '0-1') return side === 'black' ? 'win' : 'loss'
  return 'unknown'
}

const pickLines = (positions: readonly PositionAnalysisRecord[]) => {
  const fast = new Map<number, PositionAnalysisRecord>()
  const deep = new Map<number, PositionAnalysisRecord>()
  for (const position of positions) {
    ;(position.pass === 'fast' ? fast : deep).set(position.ply, position)
  }
  return { fast, deep }
}

/** White-perspective expected score of an analysed position (terminal aware). */
const whiteExpected = (
  position: PositionAnalysisRecord | undefined,
  sideToMove: Side
): number | null => {
  if (!position) return null
  if (position.terminal === 'stalemate') return 0.5
  if (position.terminal === 'checkmate') return sideToMove === 'white' ? 0 : 1
  const line = position.lines[0]
  return line ? expectedScore(line.score) : null
}

const terminalScore = (
  position: PositionAnalysisRecord | undefined,
  sideToMove: Side
): EngineScore | null => {
  if (!position) return null
  if (position.terminal === 'checkmate') return { mate: sideToMove === 'white' ? -1 : 1 }
  if (position.terminal === 'stalemate') return { cp: 0 }
  return position.lines[0]?.score ?? null
}

const sideToMoveOf = (positionKey: string): Side =>
  positionKey.split(' ')[1] === 'b' ? 'black' : 'white'

export interface BuildGameViewInput {
  readonly game: ChessGameRecord
  readonly analysis?: ChessAnalysisRecord | null
  /** Lower-cased player handle; decides the perspective. */
  readonly player: string
}

/** Builds the player-perspective view of one game. Missing data stays null. */
export const buildGameView = ({ game, analysis, player }: BuildGameViewInput): ChessGameView => {
  const white = game.tags.White ?? '?'
  const black = game.tags.Black ?? '?'
  const playerColor: Side = black.toLowerCase() === player.toLowerCase() ? 'black' : 'white'
  const { fast, deep } = pickLines(analysis?.positions ?? [])
  const increment = (game.timeControl?.incrementSeconds ?? 0) * 1000
  const base = game.timeControl?.baseSeconds
  const lastClock: Record<Side, number | null> = {
    white: base === null || base === undefined ? null : base * 1000,
    black: base === null || base === undefined ? null : base * 1000,
  }

  const moves: MoveView[] = []
  let previousFen = game.initialFen
  let previousKey = game.initialPositionKey
  let previousFeatures: PositionFeatures | null = game.initialFeatures ?? null
  for (const ply of game.plies) {
    const before = fast.get(ply.ply - 1)
    const after = fast.get(ply.ply)
    const mover = ply.color
    const evalBefore = terminalScore(before, sideToMoveOf(previousKey))
    const evalAfter = terminalScore(after, sideToMoveOf(ply.positionKey))
    const wBefore = whiteExpected(before, sideToMoveOf(previousKey))
    const wAfter = whiteExpected(after, sideToMoveOf(ply.positionKey))
    const esBefore = wBefore === null ? null : mover === 'white' ? wBefore : 1 - wBefore
    const esAfter = wAfter === null ? null : mover === 'white' ? wAfter : 1 - wAfter
    const bestLine = before?.lines[0]
    const bestUci = bestLine?.pv[0] ?? null
    const bestSan = bestLine?.pvSan[0] ?? null
    const playedBest = bestUci !== null && bestUci === ply.uci
    let esLoss: number | null = null
    let cpLoss: number | null = null
    if (esBefore !== null && esAfter !== null) {
      esLoss = playedBest ? 0 : Math.max(0, esBefore - esAfter)
    }
    if (evalBefore && evalAfter) {
      const b = cappedCp(forSide(evalBefore, mover))
      const a = cappedCp(forSide(evalAfter, mover))
      cpLoss = playedBest ? 0 : Math.max(0, b - a)
    }
    const moverMobility = previousFeatures ? previousFeatures[mover].mobility : null
    let moveClass: MoveClass | null = null
    if (moverMobility === 1) moveClass = 'forced'
    else if (esLoss !== null) moveClass = playedBest ? 'best' : classifyLoss(esLoss)
    const hadMate =
      evalBefore !== null &&
      isMate(forSide(evalBefore, mover)) &&
      expectedScore(forSide(evalBefore, mover)) === 1
    const keepsMate =
      ply.mate ||
      (evalAfter !== null &&
        isMate(forSide(evalAfter, mover)) &&
        expectedScore(forSide(evalAfter, mover)) === 1)
    const missedTactic =
      (moveClass === 'mistake' || moveClass === 'blunder') &&
      bestSan !== null &&
      (bestSan.includes('x') || bestSan.includes('+') || bestSan.includes('#'))

    let spentMs: number | null = null
    const previous = lastClock[mover]
    if (ply.clockMs !== null && previous !== null) {
      spentMs = Math.max(0, previous - ply.clockMs + increment)
    }
    lastClock[mover] = ply.clockMs

    moves.push({
      ply: ply.ply,
      color: mover,
      isPlayer: mover === playerColor,
      san: ply.san,
      uci: ply.uci,
      from: ply.uci.slice(0, 2),
      to: ply.uci.slice(2, 4),
      piece: ply.piece,
      capture: ply.capture,
      check: ply.check,
      castle: ply.castle,
      promotion: ply.promotion,
      fenBefore: previousFen,
      fen: ply.fen,
      positionKey: ply.positionKey,
      clockMs: ply.clockMs,
      spentMs,
      evalBefore,
      evalAfter,
      esBefore,
      esAfter,
      esLoss,
      cpLoss,
      accuracy: moveClass === 'forced' ? null : esLoss === null ? null : moveAccuracy(esLoss),
      moveClass,
      bestUci,
      bestSan,
      bestLineSan: bestLine?.pvSan ?? [],
      missedMate: hadMate && !keepsMate,
      missedTactic,
      alternatives: deep.get(ply.ply - 1)?.lines ?? [],
      features: ply.features ?? null,
      featuresBefore: previousFeatures,
    })
    previousFen = ply.fen
    previousKey = ply.positionKey
    previousFeatures = ply.features ?? null
  }

  const positions = game.plies.length + 1
  const analysed = [...fast.keys()].filter(key => key <= game.plies.length).length
  const opening = identifyOpening(
    game.plies.map(ply => ply.uci),
    game.tags
  )
  const playedAt = playedAtOf(game.tags)
  const date = playedAt ? playedAt.slice(0, 10) : null
  const tc = game.timeControl
  const link = game.tags.Link
  const id = game.tags.ShowcaseId ?? (link ? (chessComGameId(link) ?? link) : `game-${game.index}`)
  const source =
    game.tags.Provenance === 'synthetic-showcase' ? 'showcase' : link ? 'chesscom' : 'unknown'

  return {
    id,
    index: game.index,
    source,
    playedAt,
    date,
    hourUtc: playedAt ? new Date(playedAt).getUTCHours() : null,
    weekday: playedAt ? new Date(playedAt).getUTCDay() : null,
    playerColor,
    player: playerColor === 'white' ? white : black,
    opponent: playerColor === 'white' ? black : white,
    playerRating: toNumber(playerColor === 'white' ? game.tags.WhiteElo : game.tags.BlackElo),
    opponentRating: toNumber(playerColor === 'white' ? game.tags.BlackElo : game.tags.WhiteElo),
    outcome: outcomeOf(game.result, playerColor),
    result: game.result,
    termination: game.termination,
    terminationText: game.tags.Termination ?? null,
    timeClass: timeClassOf(game),
    baseSeconds: tc?.baseSeconds ?? null,
    incrementSeconds: tc?.incrementSeconds ?? null,
    opening,
    moves,
    analysis: {
      engine: analysis?.engine.name ?? null,
      coverage: positions === 0 ? 0 : analysed / positions,
    },
    initialFen: game.initialFen,
    finalFen: game.plies.at(-1)?.fen ?? game.initialFen,
  }
}

/** Player-move accuracy of a game (mean of move accuracies), null without analysis. */
export const gameAccuracy = (
  view: ChessGameView,
  side: 'player' | 'opponent' = 'player'
): number | null => {
  const values = view.moves
    .filter(move => move.isPlayer === (side === 'player'))
    .map(move => move.accuracy)
    .filter((value): value is number => value !== null)
  return values.length === 0 ? null : values.reduce((a, b) => a + b, 0) / values.length
}

/** Average centipawn loss of the player's moves (capped), null without analysis. */
export const averageCpLoss = (view: ChessGameView): number | null => {
  const values = view.moves
    .filter(move => move.isPlayer && move.cpLoss !== null)
    .map(move => move.cpLoss ?? 0)
  return values.length === 0 ? null : values.reduce((a, b) => a + b, 0) / values.length
}
