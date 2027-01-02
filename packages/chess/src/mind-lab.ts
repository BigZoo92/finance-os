import { assignSessions } from './collection'
import type { ChessGameView, TimeClass } from './game-view'
import { gameAccuracy } from './game-view'
import { type Comparison, clusterBootstrapMean, compareMeans, type Interval, mean } from './stats'

/**
 * Mind Lab: behavioural indicators computed from observable play only (results,
 * accuracy, clocks, order of games). They are proxies, never a psychological
 * diagnosis, and every block carries n and its limits.
 */

export const MIND_LAB_DISCLAIMER =
  'Indicateurs tirés des parties uniquement. Ce ne sont ni un diagnostic ni une mesure de l’état psychologique.'

interface GameSample {
  readonly view: ChessGameView
  readonly accuracy: number
  readonly sessionId: string
  readonly indexInSession: number
  readonly previousOutcome: ChessGameView['outcome'] | null
  readonly lossStreakBefore: number
}

const samples = (views: readonly ChessGameView[]): GameSample[] => {
  const sessions = assignSessions(views)
  return views.flatMap(view => {
    const accuracy = gameAccuracy(view)
    const session = sessions.get(view.id)
    if (accuracy === null || !session) return []
    return [
      {
        view,
        accuracy,
        sessionId: session.sessionId,
        indexInSession: session.indexInSession,
        previousOutcome: session.previousOutcome,
        lossStreakBefore: session.lossStreakBefore,
      },
    ]
  })
}

export interface TiltIndicator {
  /** Accuracy after a loss in the same session minus accuracy after a win or draw. */
  readonly comparison: Comparison | null
  /** Risk proxy in [0, 100]: 50 = no difference, higher = more drop after losses. */
  readonly riskIndex: number | null
  readonly afterLossGameIds: readonly string[]
  readonly limits: string
}

export const tiltIndicator = (views: readonly ChessGameView[]): TiltIndicator => {
  const all = samples(views)
  const afterLoss = all.filter(s => s.previousOutcome === 'loss')
  const afterOther = all.filter(s => s.previousOutcome === 'win' || s.previousOutcome === 'draw')
  const comparison = compareMeans(
    afterLoss.map(s => s.accuracy),
    afterOther.map(s => s.accuracy)
  )
  return {
    comparison,
    riskIndex:
      comparison === null ? null : Math.max(0, Math.min(100, 50 - comparison.difference * 2.5)),
    afterLossGameIds: afterLoss.map(s => s.view.id),
    limits:
      'Parties d’une même session non indépendantes. Le niveau de l’adversaire et la cadence peuvent confondre l’effet.',
  }
}

export interface EnduranceRow {
  readonly indexInSession: number
  readonly n: number
  readonly accuracy: number | null
  readonly interval: Interval | null
}

/** Accuracy by rank of the game inside its session (1st, 2nd, ... 5th and more). */
export const enduranceCurve = (views: readonly ChessGameView[]): EnduranceRow[] => {
  const all = samples(views)
  const rows: EnduranceRow[] = []
  for (let index = 0; index < 5; index += 1) {
    const bucket = all.filter(s =>
      index === 4 ? s.indexInSession >= 4 : s.indexInSession === index
    )
    const bySession = new Map<string, number[]>()
    for (const s of bucket)
      bySession.set(s.sessionId, [...(bySession.get(s.sessionId) ?? []), s.accuracy])
    rows.push({
      indexInSession: index,
      n: bucket.length,
      accuracy: mean(bucket.map(s => s.accuracy)),
      interval: clusterBootstrapMean([...bySession.values()]),
    })
  }
  return rows
}

export interface SpeedQualityBin {
  readonly label: string
  readonly maxShareOfClock: number
  readonly n: number
  readonly meanLoss: number | null
  readonly blunderRate: number | null
}

/** Decision speed vs quality: share of the remaining clock spent on a move vs ES loss. */
export const speedVsQuality = (views: readonly ChessGameView[]): SpeedQualityBin[] => {
  const bins = [
    { label: 'Éclair', maxShareOfClock: 0.01 },
    { label: 'Rapide', maxShareOfClock: 0.03 },
    { label: 'Posé', maxShareOfClock: 0.08 },
    { label: 'Long', maxShareOfClock: Number.POSITIVE_INFINITY },
  ]
  const moves = views.flatMap(view =>
    view.moves.flatMap((move, index) => {
      if (!move.isPlayer || move.spentMs === null || move.esLoss === null) return []
      const previousOwn = view.moves
        .slice(0, index)
        .reverse()
        .find(m => m.color === move.color)
      const before =
        previousOwn?.clockMs ?? (view.baseSeconds === null ? null : view.baseSeconds * 1000)
      if (before === null || before <= 0) return []
      return [
        { share: move.spentMs / before, loss: move.esLoss, blunder: move.moveClass === 'blunder' },
      ]
    })
  )
  let lower = 0
  return bins.map(bin => {
    const inBin = moves.filter(m => m.share >= lower && m.share < bin.maxShareOfClock)
    lower = bin.maxShareOfClock
    return {
      ...bin,
      n: inBin.length,
      meanLoss: mean(inBin.map(m => m.loss)),
      blunderRate: inBin.length === 0 ? null : inBin.filter(m => m.blunder).length / inBin.length,
    }
  })
}

/** Risk when leading, balanced or trailing (mover-perspective ES before the move). */
export const riskBySituation = (views: readonly ChessGameView[]) => {
  const moves = views.flatMap(view =>
    view.moves.filter(m => m.isPlayer && m.esBefore !== null && m.esLoss !== null)
  )
  const bucket = (label: string, test: (es: number) => boolean) => {
    const selected = moves.filter(m => test(m.esBefore ?? 0.5))
    return {
      label,
      n: selected.length,
      meanLoss: mean(selected.map(m => m.esLoss ?? 0)),
      forcingRate:
        selected.length === 0
          ? null
          : selected.filter(m => m.check || m.capture !== null).length / selected.length,
    }
  }
  return [
    bucket('En retard', es => es < 0.3),
    bucket('Équilibre', es => es >= 0.3 && es <= 0.7),
    bucket('En avance', es => es > 0.7),
  ]
}

/** Resilience: accuracy of the next 10 own moves after an own blunder vs the game baseline. */
export const resilience = (views: readonly ChessGameView[]) => {
  const after: number[] = []
  const baseline: number[] = []
  for (const view of views) {
    const own = view.moves.filter(m => m.isPlayer && m.accuracy !== null)
    own.forEach((move, index) => {
      if (move.moveClass === 'blunder') {
        for (const next of own.slice(index + 1, index + 11)) after.push(next.accuracy ?? 0)
      }
    })
    for (const move of own) baseline.push(move.accuracy ?? 0)
  }
  return {
    afterBlunder: mean(after),
    baseline: mean(baseline),
    comparison: compareMeans(after, baseline),
    n: after.length,
    limits: 'Les coups d’une même partie sont corrélés. L’intervalle sous-estime l’incertitude.',
  }
}

export interface CircadianRow {
  readonly label: string
  readonly hours: readonly number[]
  readonly n: number
  /** Raw mean accuracy. */
  readonly accuracy: number | null
  /** Mean accuracy re-weighted to the overall time-class mix (confounder control). */
  readonly adjustedAccuracy: number | null
}

/**
 * Circadian profile with a direct standardization on time class: the slot means are
 * recomputed with the global time-class weights, so a slot dominated by bullet does
 * not look worse only because of the cadence. Hours are UTC unless the owner sets a
 * timezone.
 */
export const circadianProfile = (views: readonly ChessGameView[]): CircadianRow[] => {
  const all = samples(views).filter(s => s.view.hourUtc !== null)
  const slots = [
    { label: 'Matin', hours: [6, 7, 8, 9, 10, 11] },
    { label: 'Après-midi', hours: [12, 13, 14, 15, 16, 17] },
    { label: 'Soirée', hours: [18, 19, 20, 21, 22] },
    { label: 'Nuit', hours: [23, 0, 1, 2, 3, 4, 5] },
  ]
  const weights = new Map<TimeClass, number>()
  for (const s of all) weights.set(s.view.timeClass, (weights.get(s.view.timeClass) ?? 0) + 1)
  return slots.map(slot => {
    const inSlot = all.filter(s => slot.hours.includes(s.view.hourUtc ?? -1))
    let weighted = 0
    let weightSum = 0
    for (const [timeClass, weight] of weights) {
      const stratum = inSlot.filter(s => s.view.timeClass === timeClass).map(s => s.accuracy)
      const m = mean(stratum)
      if (m !== null) {
        weighted += m * weight
        weightSum += weight
      }
    }
    return {
      label: slot.label,
      hours: slot.hours,
      n: inSlot.length,
      accuracy: mean(inSlot.map(s => s.accuracy)),
      adjustedAccuracy: weightSum === 0 ? null : weighted / weightSum,
    }
  })
}
