import type { ChessGameView, MoveClass } from './game-view'
import { gameAccuracy } from './game-view'
import { mean } from './stats'

/** Viz Lab datasets. Each exported definition states exactly what is drawn. */
export const VIZ_DEFINITIONS = {
  advantageFlow:
    'Flux entre états d’espérance du joueur (Perdant < 20 %, Moins bien < 40 %, Égal, Mieux > 60 %, Gagnant > 80 %) aux coups 10, 20, 30 et en fin de partie.',
  pressureMatrix:
    'Nombre moyen de pièces du joueur qui attaquent la zone du roi adverse, par phase (ouverture, milieu, finale) et par résultat.',
  mistakeConstellation:
    'Chaque point est une erreur du joueur : demi-coup en abscisse, perte d’espérance en ordonnée.',
  ratingFingerprint: 'Classement du joueur par mois et par cadence, dernier relevé de chaque mois.',
  decisionVelocity: 'Par partie : temps moyen par coup du joueur contre précision CHESS LAB.',
  chessWeather:
    'Météo du jour : Soleil si précision ≥ 80 et score ≥ 50 %, Orage si précision < 65 ou score < 25 %, sinon Nuages.',
  seismograph:
    'Amplitude moyenne des variations d’espérance (|Δ|) par demi-coup, toutes parties confondues.',
  pawnSkeleton:
    'Structures de pions les plus fréquentes au 20e demi-coup (placement des pions seulement).',
  gameGenome:
    'Code-barres d’une partie : une bande par coup du joueur, teinte selon la classe du coup.',
  chaosIndex:
    'Indice de chaos : 100 × moyenne des |Δ espérance| × (1 + part des bascules > 15 %), borné à 100.',
} as const

const state = (es: number) =>
  es < 0.2
    ? 'Perdant'
    : es < 0.4
      ? 'Moins bien'
      : es <= 0.6
        ? 'Égal'
        : es <= 0.8
          ? 'Mieux'
          : 'Gagnant'

const playerEsAt = (view: ChessGameView, ply: number): number | null => {
  const move = view.moves.find(m => m.ply === ply) ?? (ply === -1 ? view.moves.at(-1) : undefined)
  if (!move || move.esAfter === null) return null
  return move.isPlayer ? move.esAfter : 1 - move.esAfter
}

export const advantageFlow = (views: readonly ChessGameView[]) => {
  const checkpoints = [20, 40, 60, -1]
  const links = new Map<string, number>()
  for (const view of views) {
    const states = checkpoints.map((ply, index) => {
      const es = playerEsAt(view, ply)
      return es === null ? null : `${index}:${state(es)}`
    })
    for (let i = 0; i + 1 < states.length; i += 1) {
      const a = states[i]
      const b = states[i + 1]
      if (a && b) links.set(`${a}>${b}`, (links.get(`${a}>${b}`) ?? 0) + 1)
    }
  }
  return [...links.entries()].map(([key, value]) => {
    const [source, target] = key.split('>')
    return { source: source ?? '', target: target ?? '', value }
  })
}

const phaseOf = (phase: number) => (phase >= 18 ? 'Ouverture' : phase > 6 ? 'Milieu' : 'Finale')

export const pressureMatrix = (views: readonly ChessGameView[]) => {
  const cells = new Map<string, number[]>()
  for (const view of views) {
    const opponent = view.playerColor === 'white' ? 'black' : 'white'
    for (const move of view.moves) {
      if (!move.isPlayer || !move.features) continue
      const key = `${phaseOf(move.features.phase)}|${view.outcome}`
      cells.set(key, [...(cells.get(key) ?? []), move.features[opponent].kingAttackers])
    }
  }
  return [...cells.entries()].map(([key, values]) => {
    const [phase, outcome] = key.split('|')
    return { phase: phase ?? '', outcome: outcome ?? '', n: values.length, pressure: mean(values) }
  })
}

export const mistakeConstellation = (views: readonly ChessGameView[]) =>
  views.flatMap(view =>
    view.moves
      .filter(m => m.isPlayer && (m.moveClass === 'mistake' || m.moveClass === 'blunder'))
      .map(m => ({ gameId: view.id, ply: m.ply, loss: m.esLoss ?? 0, moveClass: m.moveClass }))
  )

export const ratingFingerprint = (views: readonly ChessGameView[]) => {
  const rows = new Map<string, { month: string; timeClass: string; rating: number; at: string }>()
  for (const view of views) {
    if (view.playerRating === null || !view.date || !view.playedAt) continue
    const key = `${view.date.slice(0, 7)}|${view.timeClass}`
    const existing = rows.get(key)
    if (!existing || existing.at < view.playedAt) {
      rows.set(key, {
        month: view.date.slice(0, 7),
        timeClass: view.timeClass,
        rating: view.playerRating,
        at: view.playedAt,
      })
    }
  }
  return [...rows.values()]
    .sort((a, b) => a.month.localeCompare(b.month))
    .map(({ month, timeClass, rating }) => ({ month, timeClass, rating }))
}

export const decisionVelocity = (views: readonly ChessGameView[]) =>
  views.flatMap(view => {
    const spent = view.moves.filter(m => m.isPlayer && m.spentMs !== null).map(m => m.spentMs ?? 0)
    const accuracy = gameAccuracy(view)
    const meanSpent = mean(spent)
    return accuracy === null || meanSpent === null
      ? []
      : [{ gameId: view.id, meanSpentMs: meanSpent, accuracy, timeClass: view.timeClass }]
  })

export const chessWeather = (views: readonly ChessGameView[]) => {
  const days = new Map<string, ChessGameView[]>()
  for (const view of views)
    if (view.date) days.set(view.date, [...(days.get(view.date) ?? []), view])
  return [...days.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, list]) => {
      const accuracy = mean(list.map(v => gameAccuracy(v)).filter((v): v is number => v !== null))
      const decided = list.filter(v => v.outcome !== 'unknown')
      const score =
        decided.length === 0
          ? null
          : decided.reduce(
              (s, v) => s + (v.outcome === 'win' ? 1 : v.outcome === 'draw' ? 0.5 : 0),
              0
            ) / decided.length
      let weather: 'soleil' | 'nuages' | 'orage' | 'inconnu' = 'inconnu'
      if (accuracy !== null && score !== null) {
        weather =
          accuracy >= 80 && score >= 0.5
            ? 'soleil'
            : accuracy < 65 || score < 0.25
              ? 'orage'
              : 'nuages'
      }
      return { date, games: list.length, accuracy, score, weather }
    })
}

export const seismograph = (views: readonly ChessGameView[], maxPly = 120) => {
  const amplitude = Array.from({ length: maxPly }, () => [] as number[])
  for (const view of views) {
    for (const move of view.moves) {
      if (move.ply > maxPly || move.esBefore === null || move.esAfter === null) continue
      amplitude[move.ply - 1]?.push(Math.abs(move.esBefore - move.esAfter))
    }
  }
  return amplitude.map((values, index) => ({
    ply: index + 1,
    n: values.length,
    amplitude: mean(values),
  }))
}

export const pawnSkeletons = (views: readonly ChessGameView[], ply = 20) => {
  const counts = new Map<string, string[]>()
  for (const view of views) {
    const move = view.moves.find(m => m.ply === ply)
    if (!move) continue
    const rows = (move.fen.split(' ')[0] ?? '').split('/').map(row =>
      row
        .replace(/\d/g, d => '.'.repeat(Number(d)))
        .split('')
        .map(c => (c === 'P' || c === 'p' ? c : '.'))
        .join('')
    )
    const skeleton = rows.join('/')
    counts.set(skeleton, [...(counts.get(skeleton) ?? []), view.id])
  }
  return [...counts.entries()]
    .map(([skeleton, gameIds]) => ({ skeleton, games: gameIds.length, gameIds }))
    .sort((a, b) => b.games - a.games)
    .slice(0, 12)
}

export const gameGenome = (view: ChessGameView): (MoveClass | null)[] =>
  view.moves.filter(m => m.isPlayer).map(m => m.moveClass)

export const chaosIndex = (view: ChessGameView): number | null => {
  const deltas = view.moves
    .filter(m => m.esBefore !== null && m.esAfter !== null)
    .map(m => Math.abs((m.esBefore ?? 0) - (m.esAfter ?? 0)))
  const m = mean(deltas)
  if (m === null) return null
  const swings = deltas.filter(d => d > 0.15).length / deltas.length
  return Math.min(100, 100 * m * (1 + swings) * 4)
}
