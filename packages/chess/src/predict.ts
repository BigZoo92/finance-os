import { sortByDate } from './collection'
import type { ChessGameView } from './game-view'
import { gameAccuracy } from './game-view'
import { mean } from './stats'

/**
 * Predictive model gate (C-24). Candidate: Elo expectation adjusted by recent form
 * (mean accuracy of the previous 5 games). Baseline: the Elo expectation alone.
 * Temporal validation: fit on the oldest 70 % of games, score on the newest 30 %
 * with the Brier score. The model is shown only if it beats the baseline by at
 * least 0.005 on at least 15 test games; otherwise it is rejected with the numbers.
 */

export interface ModelGate {
  readonly status: 'accepted' | 'rejected' | 'insufficient'
  readonly trainGames: number
  readonly testGames: number
  readonly brierBaseline: number | null
  readonly brierModel: number | null
  readonly coefficient: number | null
  readonly reason: string
}

const points = (view: ChessGameView) =>
  view.outcome === 'win' ? 1 : view.outcome === 'draw' ? 0.5 : 0
const eloExpectation = (view: ChessGameView) =>
  view.playerRating === null || view.opponentRating === null
    ? null
    : 1 / (1 + 10 ** ((view.opponentRating - view.playerRating) / 400))

interface Row {
  readonly y: number
  readonly elo: number
  readonly form: number
}

const brier = (rows: readonly Row[], beta: number) =>
  mean(rows.map(r => (Math.max(0.01, Math.min(0.99, r.elo + beta * r.form)) - r.y) ** 2)) ?? 0

export const evaluateFormModel = (views: readonly ChessGameView[]): ModelGate => {
  const sorted = sortByDate(views).filter(v => v.outcome !== 'unknown')
  const accuracies = sorted.map(v => gameAccuracy(v))
  const overall = mean(accuracies.filter((a): a is number => a !== null)) ?? 0
  const rows: Row[] = []
  sorted.forEach((view, index) => {
    const elo = eloExpectation(view)
    const previous = accuracies
      .slice(Math.max(0, index - 5), index)
      .filter((a): a is number => a !== null)
    if (elo === null || previous.length < 3) return
    rows.push({ y: points(view), elo, form: ((mean(previous) ?? overall) - overall) / 100 })
  })
  const cut = Math.floor(rows.length * 0.7)
  const train = rows.slice(0, cut)
  const test = rows.slice(cut)
  if (train.length < 20 || test.length < 15) {
    return {
      status: 'insufficient',
      trainGames: train.length,
      testGames: test.length,
      brierBaseline: null,
      brierModel: null,
      coefficient: null,
      reason: 'Pas assez de parties pour une validation temporelle.',
    }
  }
  let bestBeta = 0
  let bestScore = brier(train, 0)
  for (let beta = -3; beta <= 3.0001; beta += 0.1) {
    const score = brier(train, beta)
    if (score < bestScore) {
      bestScore = score
      bestBeta = beta
    }
  }
  const brierBaseline = brier(test, 0)
  const brierModel = brier(test, bestBeta)
  const accepted = brierBaseline - brierModel >= 0.005
  return {
    status: accepted ? 'accepted' : 'rejected',
    trainGames: train.length,
    testGames: test.length,
    brierBaseline,
    brierModel,
    coefficient: bestBeta,
    reason: accepted
      ? 'La forme récente améliore la prévision Elo sur les parties les plus récentes.'
      : 'La forme récente ne bat pas la simple espérance Elo hors échantillon. Modèle non affiché.',
  }
}
