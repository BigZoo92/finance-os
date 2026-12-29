import { chronoscope, criticalPoints, multiverse } from './analysis-views'
import { positionAfter } from './branches'
import {
  applyFilter,
  assignSessions,
  type ChessFilter,
  compareGroups,
  sortByDate,
  summarize,
} from './collection'
import type {
  ChessGameDetailDto,
  ChessGameSummaryDto,
  ChessOverviewDto,
  ChessProvenance,
} from './contracts/dto'
import { computeDna, dnaPeriods, pickArchetype } from './dna'
import { endgameLab } from './endgame'
import { type ChessGameView, gameAccuracy } from './game-view'
import { hallOfGlory } from './glory'
import {
  circadianProfile,
  enduranceCurve,
  MIND_LAB_DISCLAIMER,
  resilience,
  riskBySituation,
  speedVsQuality,
  tiltIndicator,
} from './mind-lab'
import { motifTrend, museumPieces, recurringMistakeGraph } from './museum'
import { buildOpeningUniverse, evaluationAtMove, repertoireGaps } from './opening-universe'
import { evaluateFormModel } from './predict'
import { runResearch } from './research'
import { expectedScore } from './score'
import { ghostBoard, type Orientation, pieceAtlas, sessionLandscape, tiltTerrain } from './space'
import { milestones, plateaus, retrospectives } from './time-machine'
import { buildExercises } from './training'
import { TWIN_FEATURES, twinCases, twinEvaluation } from './twin'
import {
  advantageFlow,
  chaosIndex,
  chessWeather,
  decisionVelocity,
  gameGenome,
  mistakeConstellation,
  pawnSkeletons,
  pressureMatrix,
  ratingFingerprint,
  seismograph,
  VIZ_DEFINITIONS,
} from './vizlab'

/**
 * Public allowlist projections. Each builder copies named fields from the views;
 * nothing private exists in a view (no journal, no notes, no settings), and the
 * builders never spread an object they did not construct.
 */

export interface ChessDataset {
  readonly provenance: ChessProvenance
  readonly player: string
  readonly generatedAt: string
  readonly views: readonly ChessGameView[]
  readonly timezone?: string
}

export const METHODOLOGY =
  'Précision CHESS LAB : 100 × exp(−5 × perte d’espérance de gain), espérance logistique de l’évaluation Stockfish (budget fixe). Méthode propre, sans lien avec les scores Chess.com.'

export const UNAFFILIATED_NOTICE =
  'CHESS LAB n’est ni affilié ni approuvé par Chess.com. Données de parties terminées uniquement.'

export const gameSummary = (view: ChessGameView): ChessGameSummaryDto => ({
  id: view.id,
  date: view.date,
  playedAt: view.playedAt,
  opponent: view.opponent,
  playerColor: view.playerColor,
  playerRating: view.playerRating,
  opponentRating: view.opponentRating,
  outcome: view.outcome,
  result: view.result,
  termination: view.termination,
  timeClass: view.timeClass,
  opening: view.opening.name,
  openingFamily: view.opening.family,
  plies: view.moves.length,
  accuracy: gameAccuracy(view),
  chaos: chaosIndex(view),
  engine: view.analysis.engine,
  coverage: view.analysis.coverage,
})

export const overviewDto = (dataset: ChessDataset, filter: ChessFilter = {}): ChessOverviewDto => {
  const views = sortByDate(applyFilter(dataset.views, filter))
  const summary = summarize(views)
  const comparison = (by: Parameters<typeof compareGroups>[1]) =>
    compareGroups(views, by).map(row => ({
      key: row.key,
      games: row.games,
      score: row.score,
      accuracy: row.accuracy,
    }))
  const notices = [UNAFFILIATED_NOTICE, METHODOLOGY]
  if (dataset.provenance === 'showcase') {
    notices.unshift(
      'Parties synthétiques générées pour la démonstration (joueur fictif ivoire_lab), analysées par Stockfish.'
    )
  }
  return {
    provenance: dataset.provenance,
    player: dataset.player,
    generatedAt: dataset.generatedAt,
    engine: views.find(v => v.analysis.engine !== null)?.analysis.engine ?? null,
    summary: {
      games: summary.games,
      wins: summary.wins,
      draws: summary.draws,
      losses: summary.losses,
      score: summary.score,
      accuracy: summary.accuracy,
      analysedGames: summary.analysedGames,
      coverage: summary.coverage,
      firstDate: summary.firstDate,
      lastDate: summary.lastDate,
      ratingLast: summary.ratingLast,
      ratingDelta: summary.ratingDelta,
    },
    comparisons: {
      timeClass: comparison('timeClass'),
      color: comparison('color'),
      month: comparison('month'),
    },
    ratingSeries: views.flatMap(v =>
      v.date !== null && v.playerRating !== null
        ? [{ date: v.date, rating: v.playerRating, timeClass: v.timeClass }]
        : []
    ),
    accuracySeries: views.flatMap(v => {
      const accuracy = gameAccuracy(v)
      return accuracy === null ? [] : [{ gameId: v.id, date: v.date, accuracy }]
    }),
    openingFamilies: [...new Set(dataset.views.map(v => v.opening.family))].sort(),
    recent: views.slice(-8).reverse().map(gameSummary),
    notices,
  }
}

export const gameListDto = (
  dataset: ChessDataset,
  filter: ChessFilter,
  limit: number,
  offset: number
) => {
  const views = sortByDate(applyFilter(dataset.views, filter)).reverse()
  return {
    provenance: dataset.provenance,
    total: views.length,
    items: views.slice(offset, offset + limit).map(gameSummary),
  }
}

export const gameDetailDto = (dataset: ChessDataset, gameId: string): ChessGameDetailDto | null => {
  const view = dataset.views.find(v => v.id === gameId)
  if (!view) return null
  const chrono = chronoscope(view)
  return {
    provenance: dataset.provenance,
    game: gameSummary(view),
    initialFen: view.initialFen,
    moves: view.moves.map(move => ({
      ply: move.ply,
      color: move.color,
      isPlayer: move.isPlayer,
      san: move.san,
      uci: move.uci,
      fen: move.fen,
      clockMs: move.clockMs,
      spentMs: move.spentMs,
      evalAfter: move.evalAfter,
      expectedScore: move.evalAfter === null ? null : expectedScore(move.evalAfter),
      esLoss: move.esLoss,
      accuracy: move.accuracy,
      moveClass: move.moveClass,
      bestSan: move.bestSan,
      missedMate: move.missedMate,
      missedTactic: move.missedTactic,
    })),
    critical: criticalPoints(view).map(p => ({
      ply: p.ply,
      san: p.san,
      isPlayer: p.isPlayer,
      swing: p.swing,
    })),
    multiverse: multiverse(view).map(node => ({
      ply: node.ply,
      fen: node.fen,
      playedSan: node.playedSan,
      playedExpectedScore: node.playedExpectedScore,
      branches: node.branches.map(b => ({
        rank: b.rank,
        firstSan: b.firstSan,
        line: [...b.line],
        expectedScore: b.expectedScore,
        isPlayed: b.isPlayed,
        fenAfter: positionAfter(node.fen, b.line.slice(0, 1)),
      })),
    })),
    chronoscope: {
      hasClocks: chrono.hasClocks,
      baseSeconds: chrono.baseSeconds,
      incrementSeconds: chrono.incrementSeconds,
      timeLossCorrelation: chrono.timeLossCorrelation,
      longestThinkPly: chrono.longestThinkPly,
      lowestClockMs: chrono.lowestClockMs,
    },
    genome: gameGenome(view),
    methodology: METHODOLOGY,
  }
}

export const identityDto = (dataset: ChessDataset, filter: ChessFilter = {}) => {
  const views = applyFilter(dataset.views, filter)
  const dimensions = computeDna(views)
  return {
    provenance: dataset.provenance,
    dimensions: dimensions.map(d => ({
      id: d.id,
      label: d.label,
      value: d.value,
      formula: d.formula,
      n: d.n,
      limits: d.limits,
      evidenceGameIds: d.evidenceGameIds.slice(0, 12),
    })),
    archetype: pickArchetype(dimensions),
    periods: dnaPeriods(views),
    comparisons: {
      color: compareGroups(views, 'color').map(r => ({
        key: r.key,
        games: r.games,
        score: r.score,
        accuracy: r.accuracy,
      })),
      timeClass: compareGroups(views, 'timeClass').map(r => ({
        key: r.key,
        games: r.games,
        score: r.score,
        accuracy: r.accuracy,
      })),
      outcome: compareGroups(views, 'outcome').map(r => ({
        key: r.key,
        games: r.games,
        score: r.score,
        accuracy: r.accuracy,
      })),
    },
  }
}

export const mindLabDto = (dataset: ChessDataset, filter: ChessFilter = {}) => {
  const views = applyFilter(dataset.views, filter)
  const tilt = tiltIndicator(views)
  const res = resilience(views)
  return {
    provenance: dataset.provenance,
    disclaimer: MIND_LAB_DISCLAIMER,
    tilt: {
      comparison: tilt.comparison,
      riskIndex: tilt.riskIndex,
      limits: tilt.limits,
      evidenceGameIds: tilt.afterLossGameIds.slice(0, 12),
    },
    endurance: enduranceCurve(views),
    speedVsQuality: speedVsQuality(views),
    risk: riskBySituation(views),
    resilience: {
      afterBlunder: res.afterBlunder,
      baseline: res.baseline,
      n: res.n,
      limits: res.limits,
    },
    circadian: circadianProfile(views),
  }
}

export const openingsDto = (dataset: ChessDataset, filter: ChessFilter = {}) => {
  const views = applyFilter(dataset.views, filter)
  const universe = buildOpeningUniverse(views)
  const nodes = universe.nodes.filter(n => n.games >= 2 || n.depth <= 2)
  const keep = new Set(nodes.map(n => n.key))
  return {
    provenance: dataset.provenance,
    rootKey: universe.rootKey,
    nodes: nodes.map(n => ({
      key: n.key,
      depth: n.depth,
      games: n.games,
      playerScore: n.playerScore,
      expectedScore: n.expectedScore,
      isTransposition: n.isTransposition,
      family: n.family,
      opening: n.opening,
      line: n.line.join(' '),
      gameIds: [...n.gameIds],
    })),
    edges: universe.edges
      .filter(e => keep.has(e.from) && keep.has(e.to))
      .map(e => ({ from: e.from, to: e.to, san: e.san, byPlayer: e.byPlayer, games: e.games })),
    gaps: repertoireGaps(universe).map(g => ({
      key: g.key,
      reason: g.reason,
      games: g.games,
      detail: g.detail,
      gameIds: g.gameIds.slice(0, 8),
    })),
    evaluationAtMove20: evaluationAtMove(views, 20),
    families:
      compareGroups(views, 'timeClass').length === 0
        ? []
        : [...new Set(views.map(v => v.opening.name))]
            .map(name => {
              const list = views.filter(v => v.opening.name === name)
              const s = summarize(list)
              return { name, games: list.length, score: s.score, accuracy: s.accuracy }
            })
            .sort((a, b) => b.games - a.games),
  }
}

export const spaceDto = (
  dataset: ChessDataset,
  options: {
    piece?: 'p' | 'n' | 'b' | 'r' | 'q' | 'k'
    orientation?: Orientation
    side?: 'player' | 'opponent'
  },
  filter: ChessFilter = {}
) => {
  const views = applyFilter(dataset.views, filter)
  const ghost = ghostBoard(views, options)
  const sessions = assignSessions(views)
  return {
    provenance: dataset.provenance,
    ghost: {
      heat: [...ghost.heat],
      trajectories: [...ghost.trajectories],
      flow: [...ghost.flow],
      moves: ghost.moves,
    },
    atlas: pieceAtlas(views),
    terrain: tiltTerrain(views, sessions),
    landscape: sessionLandscape(views, sessions),
  }
}

export const endgamesDto = (dataset: ChessDataset, filter: ChessFilter = {}) => {
  const lab = endgameLab(applyFilter(dataset.views, filter))
  return {
    provenance: dataset.provenance,
    families: lab.families,
    games: lab.games.slice(0, 40),
    syzygy:
      'Tables Syzygy non installées : 3 à 5 pièces pèsent environ 1 Go, 6 pièces environ 150 Go. Option propriétaire, sans effet sur les contrats.',
  }
}

/**
 * Chess Twin study on the whole dataset (filters do not apply: a held-out split needs
 * every game). Memoized per dataset because the evaluation is O(test x train).
 */
const twinMemo = new WeakMap<readonly ChessGameView[], ReturnType<typeof buildTwinStudy>>()
const buildTwinStudy = (views: readonly ChessGameView[]) => ({
  features: [...TWIN_FEATURES],
  evaluation: twinEvaluation(views),
  cases: twinCases(views),
})
const twinStudy = (views: readonly ChessGameView[]) => {
  const cached = twinMemo.get(views)
  if (cached) return cached
  const study = buildTwinStudy(views)
  twinMemo.set(views, study)
  return study
}

export const discoveriesDto = (dataset: ChessDataset, filter: ChessFilter = {}) => {
  const views = applyFilter(dataset.views, filter)
  return {
    provenance: dataset.provenance,
    research: runResearch(views),
    model: evaluateFormModel(views),
    viz: {
      definitions: VIZ_DEFINITIONS,
      advantageFlow: advantageFlow(views),
      pressureMatrix: pressureMatrix(views),
      mistakeConstellation: mistakeConstellation(views),
      ratingFingerprint: ratingFingerprint(views),
      decisionVelocity: decisionVelocity(views),
      chessWeather: chessWeather(views),
      seismograph: seismograph(views),
      pawnSkeletons: pawnSkeletons(views).map(s => ({ skeleton: s.skeleton, games: s.games })),
      chaos: views.map(v => ({ gameId: v.id, chaos: chaosIndex(v) })),
    },
    twin: twinStudy(dataset.views),
  }
}

/** Public practice: positions from completed games only, precomputed. */
export const trainingDto = (dataset: ChessDataset) => ({
  provenance: dataset.provenance,
  exercises: buildExercises(dataset.views).map(e => ({
    id: e.id,
    gameId: e.gameId,
    ply: e.ply,
    fen: e.fen,
    motif: e.motif,
    difficulty: e.difficulty,
    solutionSan: e.solutionSan,
  })),
})

export const journeyDto = (dataset: ChessDataset) => ({
  provenance: dataset.provenance,
  milestones: milestones(dataset.views),
  plateaus: plateaus(dataset.views),
  retrospectives: retrospectives(dataset.views),
})

export const galleryDto = (dataset: ChessDataset) => {
  const pieces = museumPieces(dataset.views)
  return {
    provenance: dataset.provenance,
    glory: hallOfGlory(dataset.views).slice(0, 24),
    museum: pieces
      .sort((a, b) => b.esLoss - a.esLoss)
      .slice(0, 40)
      .map(p => ({
        gameId: p.gameId,
        ply: p.ply,
        san: p.san,
        bestSan: p.bestSan,
        moveClass: p.moveClass,
        esLoss: p.esLoss,
        motif: p.motif,
        fen: p.fenBefore,
        date: p.date,
      })),
    graph: recurringMistakeGraph(pieces),
    trend: motifTrend(pieces, dataset.views),
  }
}
