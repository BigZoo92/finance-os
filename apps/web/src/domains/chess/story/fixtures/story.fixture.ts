import {
  type ChessStoryDto,
  type ChessStoryGame,
  type ChessStoryScore,
  chessStorySchema,
} from '@finance-os/chess/story-contract'

/** Invented story, small on purpose: every figure below is made up. */

const score = (games: number, share: number | null = null): ChessStoryScore => ({
  games,
  score: games > 0 ? (share ?? 0.5) : null,
  expected: games > 0 ? 0.5 : null,
  error: games > 0 ? 0.1 : null,
})

const game = (id: number, overrides: Partial<ChessStoryGame> = {}): ChessStoryGame => ({
  gameId: `fixture-${id}`,
  playedAt: `2031-03-0${id}T22:30:00Z`,
  color: 'white',
  outcome: 'loss',
  rating: 900 - id * 10,
  opponentRating: 905,
  opening: 'Italienne',
  moves: 24,
  ending: 'checkmate',
  ...overrides,
})

const BACK_RANK = '6k1/5ppp/8/8/8/8/5PPP/R5K1'

export const fullStory: ChessStoryDto = chessStorySchema.parse({
  provenance: 'published',
  generatedAt: '2031-03-10T08:00:00Z',
  timezone: 'Europe/Paris',
  span: { from: '2031-03-01T22:30:00Z', to: '2031-03-09T10:00:00Z' },
  games: 1234,
  rating: {
    timeClass: 'rapid',
    gameIds: ['fixture-1', 'fixture-2', 'fixture-3'],
    playedAt: ['2031-03-01T22:30:00Z', '2031-03-02T22:30:00Z', '2031-03-03T22:30:00Z'],
    ratings: [890, 880, 941],
    opponentRatings: [905, null, 930],
    outcomes: ['loss', 'loss', 'win'],
  },
  fall: { low: 880, games: [game(1), game(2)] },
  longestSession: [
    game(4, { outcome: 'win' }),
    game(4, { gameId: 'fixture-5', outcome: 'draw', ending: 'draw' }),
    game(4, { gameId: 'fixture-6', ending: 'timeout' }),
  ],
  hours: Array.from({ length: 24 }, (_, hour) => score(hour === 21 ? 30 : hour === 9 ? 1 : 0, 0.6)),
  weekdays: Array.from({ length: 7 }, (_, day) => score(day + 1, 0.4 + day / 20)),
  mates: {
    suffered: {
      total: 7,
      backRank: 3,
      squares: [
        {
          square: 'g8',
          count: 5,
          byPiece: [
            { piece: 'r', count: 3 },
            { piece: 'q', count: 2 },
          ],
          castled: 4,
          backRank: 3,
          queenContact: 2,
          averageMoves: 28,
          examples: [
            {
              gameId: 'fixture-7',
              playedAt: '2031-03-07T12:00:00Z',
              fen: 'R5k1/5ppp/8/8/8/8/5PPP/6K1',
              move: 'a1a8',
              piece: 'r',
              color: 'black',
              opponentRating: 912,
              moves: 28,
            },
          ],
        },
      ],
    },
    given: { total: 0, backRank: 0, squares: [] },
  },
  openings: {
    white: {
      score: score(60, 0.5),
      tree: [
        {
          san: 'e4',
          uci: 'e2e4',
          opening: 'Italienne',
          score: score(50, 0.55),
          children: [
            { san: 'e5', uci: 'e7e5', opening: 'Italienne', score: score(41, 0.8), children: [] },
            { san: 'c5', uci: 'c7c5', opening: 'Sicilienne', score: score(9, 0.3), children: [] },
          ],
        },
        { san: 'd4', uci: 'd2d4', opening: 'Pion dame', score: score(10, 0.4), children: [] },
      ],
      families: [
        { name: 'Italienne', score: score(41, 0.8) },
        { name: 'Sicilienne', score: score(9, 0.3) },
      ],
    },
    black: { score: score(0), tree: [], families: [] },
  },
  turnarounds: [
    { kind: 'comeback', balance: -7, game: game(3, { outcome: 'win' }) },
    { kind: 'collapse', balance: 6, game: game(8) },
  ],
  missedMates: {
    analysedGames: 40,
    positions: 3,
    games: 3,
    lost: 1,
    drawn: 0,
    delivered: 12,
    opponentGames: 2,
    puzzles: [
      {
        gameId: 'fixture-9',
        playedAt: '2031-03-08T12:00:00Z',
        fen: BACK_RANK,
        color: 'white',
        mates: [{ uci: 'a1a8', san: 'Ra8#' }],
        played: 'Nf3',
        opponentRating: 921,
        outcome: 'win',
        clockSeconds: 75,
        moveNumber: 26,
        timeClass: 'rapid',
      },
    ],
  },
  streaks: {
    afterLosses: [score(20, 0.5), score(12, 0.45), score(6, 0.4)],
    afterWins: [score(20, 0.5), score(12, 0.55), score(6, 0.6)],
  },
  advice: [
    {
      id: 'back-rank',
      title: 'Ouvre une fenêtre à ton roi',
      figure: '3 sur 7',
      detail: 'mats reçus sur la dernière rangée.',
      confidence: 'tentative',
      games: 7,
    },
  ],
})

/** No missed mate among the analysed games, as in the demonstration games. */
export const showcaseStory: ChessStoryDto = chessStorySchema.parse({
  ...fullStory,
  provenance: 'showcase',
  timezone: 'UTC',
  missedMates: { ...fullStory.missedMates, positions: 0, games: 0, lost: 0, puzzles: [] },
})

export const emptyStory: ChessStoryDto = chessStorySchema.parse({
  ...fullStory,
  span: null,
  games: 0,
  rating: null,
  fall: null,
  longestSession: [],
  hours: Array.from({ length: 24 }, () => score(0)),
  weekdays: Array.from({ length: 7 }, () => score(0)),
  mates: { suffered: fullStory.mates.given, given: fullStory.mates.given },
  openings: { white: fullStory.openings.black, black: fullStory.openings.black },
  turnarounds: [],
  missedMates: {
    ...fullStory.missedMates,
    analysedGames: 0,
    positions: 0,
    games: 0,
    lost: 0,
    delivered: 0,
    opponentGames: 0,
    puzzles: [],
  },
  streaks: {
    afterLosses: [score(0), score(0), score(0)],
    afterWins: [score(0), score(0), score(0)],
  },
  advice: [],
})
