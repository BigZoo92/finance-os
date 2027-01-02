import { describe, expect, it } from 'bun:test'
import { chessStorySchema } from '../contracts/story'
import type { ChessGameView, MoveView } from '../game-view'
import type { ChessDataset } from '../public-dto'
import { loadShowcaseDataset } from '../showcase/load'
import { chessStoryDto } from './index'

const move = (overrides: Partial<MoveView> = {}): MoveView => ({
  ply: 1,
  color: 'white',
  isPlayer: true,
  san: 'e4',
  uci: 'e2e4',
  from: 'e2',
  to: 'e4',
  piece: 'p',
  capture: null,
  check: false,
  castle: null,
  promotion: null,
  fenBefore: '',
  fen: '',
  positionKey: '',
  clockMs: null,
  spentMs: null,
  evalBefore: null,
  evalAfter: null,
  esBefore: null,
  esAfter: null,
  esLoss: null,
  cpLoss: null,
  accuracy: null,
  moveClass: null,
  bestUci: null,
  bestSan: null,
  bestLineSan: [],
  missedMate: false,
  missedTactic: false,
  alternatives: [],
  features: null,
  featuresBefore: null,
  ...overrides,
})

/** Game `n` of a synthetic series, one day apart unless `playedAt` says otherwise. */
const game = (n: number, overrides: Partial<ChessGameView> = {}): ChessGameView => {
  const playedAt = new Date(Date.UTC(2026, 0, 1 + n, 12)).toISOString()
  return {
    id: `g${n}`,
    index: n,
    source: 'unknown',
    playedAt,
    date: playedAt.slice(0, 10),
    hourUtc: 12,
    weekday: 0,
    playerColor: 'white',
    player: 'me',
    opponent: 'them',
    playerRating: 1000,
    opponentRating: 1000,
    outcome: 'win',
    result: '1-0',
    termination: 'declared',
    terminationText: null,
    timeClass: 'rapid',
    baseSeconds: 600,
    incrementSeconds: 0,
    opening: { name: 'Test Opening', family: 'Test', key: 'test' },
    moves: [],
    analysis: { engine: null, coverage: 0 },
    initialFen: '',
    finalFen: '8/8/8/8/8/8/8/8 w - - 0 1',
    ...overrides,
  }
}

const dataset = (views: ChessGameView[], timezone?: string): ChessDataset => ({
  provenance: 'private',
  player: 'me',
  generatedAt: '2026-12-01T00:00:00Z',
  views,
  ...(timezone === undefined ? {} : { timezone }),
})

const story = (views: ChessGameView[], timezone?: string) =>
  chessStorySchema.parse(chessStoryDto(dataset(views, timezone)))

/** `minutes` after the first game of an evening. */
const at = (minutes: number) => new Date(Date.UTC(2026, 2, 1, 18, minutes)).toISOString()

describe('chess story window', () => {
  it('keeps the 365 days that end with the last game', () => {
    const day = (offset: number) => new Date(Date.UTC(2026, 11, 1) - offset * 86_400_000)
    const result = story([
      game(1, { playedAt: day(366).toISOString() }),
      game(2, { playedAt: day(365).toISOString() }),
      game(3, { playedAt: day(0).toISOString() }),
      game(4, { playedAt: day(0).toISOString(), outcome: 'unknown' }),
      game(5, { playedAt: null }),
    ])
    expect(result.games).toBe(2)
    expect(result.span?.from).toBe(day(365).toISOString())
  })

  it('buckets hours and weekdays in the dataset zone, UTC when the zone is unknown', () => {
    const views = [game(1, { playedAt: '2026-03-01T23:30:00Z' })]
    const paris = story(views, 'Europe/Paris')
    expect(paris.hours[0]?.games).toBe(1)
    expect(paris.weekdays[0]?.games).toBe(1)
    const unknown = story(views, 'Nowhere/Nothing')
    expect(unknown.timezone).toBe('UTC')
    expect(unknown.hours[23]?.games).toBe(1)
    expect(unknown.weekdays[6]?.games).toBe(1)
  })

  it('is valid and empty without games', () => {
    const result = story([])
    expect(result).toMatchObject({ games: 0, span: null, rating: null, fall: null })
    expect(result.longestSession).toEqual([])
    expect(result.advice).toEqual([])
    expect(result.hours[0]).toEqual({ games: 0, score: null, expected: null, error: null })
  })

  it('parses the showcase dataset and caches it', () => {
    const showcase = loadShowcaseDataset()
    const result = chessStoryDto(showcase)
    expect(chessStorySchema.safeParse(result).success).toBe(true)
    expect(result.games).toBeGreaterThan(0)
    expect(chessStoryDto(showcase)).toBe(result)
  })
})

describe('chess story series', () => {
  const lost = (n: number, playerRating: number) => game(n, { outcome: 'loss', playerRating })

  it('tells the fall that leads to the lowest rating', () => {
    const result = story([
      game(1, { playerRating: 1100 }),
      lost(2, 1090),
      lost(3, 1080),
      lost(4, 1070),
      game(5, { playerRating: 1085 }),
    ])
    expect(result.fall?.low).toBe(1070)
    expect(result.fall?.games.map(g => g.gameId)).toEqual(['g2', 'g3', 'g4'])
  })

  it('falls back to the longest run of defeats, capped at eight, and needs three', () => {
    const run = Array.from({ length: 9 }, (_, i) => lost(i + 2, 1200 - i))
    const long = story([game(1, { playerRating: 900 }), ...run])
    expect(long.fall?.games).toHaveLength(8)
    expect(long.fall?.low).toBe(1192)
    expect(story([lost(1, 1000), lost(2, 990)]).fall).toBeNull()
  })

  it('finds the longest session and counts streaks inside a session only', () => {
    const result = story([
      game(1, { playedAt: at(0), outcome: 'loss' }),
      game(2, { playedAt: at(20), outcome: 'loss' }),
      game(3, { playedAt: at(40), outcome: 'loss' }),
      game(4, { playedAt: at(200), outcome: 'win' }),
      game(5, { playedAt: at(220), outcome: 'win' }),
    ])
    expect(result.longestSession.map(g => g.gameId)).toEqual(['g1', 'g2', 'g3'])
    expect(result.streaks.afterLosses.map(s => s.games)).toEqual([3, 1, 1])
    expect(result.streaks.afterWins.map(s => s.games)).toEqual([4, 1, 0])
    expect(story([game(1), game(2)]).longestSession).toEqual([])
  })
})

describe('chess story mates', () => {
  const mated = (n: number, finalFen: string, last: Partial<MoveView>) =>
    game(n, {
      outcome: 'loss',
      termination: 'checkmate',
      finalFen,
      moves: [move({ color: 'black', isPlayer: false, ...last })],
    })

  it('flags back rank mates and queen contact on the losing king square', () => {
    const result = story([
      mated(1, '6k1/8/8/8/8/8/5PPP/3r2K1 w - - 0 2', { piece: 'r', to: 'd1', uci: 'd8d1' }),
      mated(2, '6k1/8/8/8/8/8/6q1/6K1 w - - 0 2', { piece: 'q', to: 'g2', uci: 'g5g2' }),
    ])
    expect(result.mates.suffered).toMatchObject({ total: 2, backRank: 1 })
    expect(result.mates.suffered.squares[0]).toMatchObject({
      square: 'g1',
      count: 2,
      backRank: 1,
      queenContact: 1,
    })
    expect(result.mates.suffered.squares[0]?.examples.map(e => e.gameId)).toEqual(['g2', 'g1'])
    expect(result.mates.given.total).toBe(0)
  })
})

describe('chess story turnarounds', () => {
  /** The opponent takes a rook, then the player takes it back after `held` plies. */
  const swing = (held: number) =>
    game(held, {
      moves: [
        move({ isPlayer: false, capture: 'r' }),
        ...Array.from({ length: held - 1 }, () => move()),
        move({ capture: 'r' }),
      ],
    })

  it('needs the balance held for six plies', () => {
    expect(story([swing(5)]).turnarounds).toEqual([])
    expect(story([swing(6)]).turnarounds).toMatchObject([{ kind: 'comeback', balance: -5 }])
  })
})

describe('chess story missed mates', () => {
  const missed = move({
    ply: 5,
    san: 'Kf1',
    fenBefore: '6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1',
    evalBefore: { mate: 1 },
    clockMs: 42_400,
  })

  it('reports a mate in one that was not played', () => {
    const result = story([
      game(1, { outcome: 'loss', moves: [missed], analysis: { engine: 'x', coverage: 1 } }),
      game(2, { moves: [move({ ...missed, san: 'Ra8#' })] }),
      game(3, { moves: [move({ ...missed, evalBefore: { mate: 3 } })] }),
    ])
    expect(result.missedMates).toMatchObject({
      analysedGames: 1,
      positions: 1,
      games: 1,
      lost: 1,
      drawn: 0,
      opponentGames: 0,
    })
    expect(result.missedMates.puzzles).toMatchObject([
      { gameId: 'g1', mates: [{ uci: 'a1a8', san: 'Ra8#' }], played: 'Kf1', clockSeconds: 42 },
    ])
  })
})

describe('chess story advice', () => {
  const backRankMate = (n: number) =>
    game(n, {
      outcome: 'loss',
      termination: 'checkmate',
      finalFen: '6k1/8/8/8/8/8/5PPP/3r2K1 w - - 0 2',
      moves: [move({ color: 'black', isPlayer: false, piece: 'r', to: 'd1', uci: 'd8d1' })],
    })
  const backRank = (count: number) =>
    story(Array.from({ length: count }, (_, n) => backRankMate(n))).advice.find(
      a => a.id === 'back-rank'
    )

  it('stays silent under twelve cases and is solid from a hundred', () => {
    expect(backRank(11)).toBeUndefined()
    expect(backRank(12)?.confidence).toBe('tentative')
    expect(backRank(100)?.confidence).toBe('solid')
  })

  it('rates a comparison solid only with two large groups beyond chance', () => {
    const evenings = (pairs: number) =>
      Array.from({ length: pairs }, (_, n) => [
        game(2 * n, { playedAt: new Date(Date.UTC(2026, 0, 1 + n, 12)).toISOString() }),
        game(2 * n + 1, {
          playedAt: new Date(Date.UTC(2026, 0, 1 + n, 14)).toISOString(),
          outcome: 'loss',
        }),
        game(1000 + n, {
          playedAt: new Date(Date.UTC(2026, 0, 1 + n, 14, 10)).toISOString(),
          outcome: 'loss',
        }),
      ]).flat()
    const afterLoss = (pairs: number) =>
      story(evenings(pairs)).advice.find(a => a.id === 'after-loss')
    expect(afterLoss(12)?.confidence).toBe('tentative')
    expect(afterLoss(40)?.confidence).toBe('solid')
  })
})
