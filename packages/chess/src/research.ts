import { assignSessions } from './collection'
import type { ChessGameView } from './game-view'
import { gameAccuracy } from './game-view'
import { benjaminiHochberg, type Comparison, compareMeans } from './stats'

/**
 * Personal Research Lab: a fixed list of hypotheses tested on game accuracy, with
 * Hedges' g, a 95 % interval, Welch p-values and Benjamini-Hochberg correction
 * across the whole family. A finding is "robust" only when the BH-adjusted p is
 * below 0.05, |g| ≥ 0.2 and both groups have at least 15 games; otherwise it is
 * "exploratory". Games within a session are not independent, so intervals are
 * optimistic: this caveat is attached to every result.
 */

export interface Hypothesis {
  readonly id: string
  readonly question: string
  readonly groupA: string
  readonly groupB: string
  readonly split: (
    view: ChessGameView,
    context: { readonly indexInSession: number; readonly previousOutcome: string | null }
  ) => 'A' | 'B' | null
}

export const HYPOTHESES: readonly Hypothesis[] = [
  {
    id: 'white-vs-black',
    question: 'Joue-t-il plus juste avec les Blancs ?',
    groupA: 'Blancs',
    groupB: 'Noirs',
    split: v => (v.playerColor === 'white' ? 'A' : 'B'),
  },
  {
    id: 'blitz-vs-rapid',
    question: 'Le blitz coûte-t-il de la précision face au rapide ?',
    groupA: 'Blitz',
    groupB: 'Rapide',
    split: v => (v.timeClass === 'blitz' ? 'A' : v.timeClass === 'rapid' ? 'B' : null),
  },
  {
    id: 'after-loss',
    question: 'La précision baisse-t-elle juste après une défaite ?',
    groupA: 'Après défaite',
    groupB: 'Après gain ou nulle',
    split: (_, c) => (c.previousOutcome === 'loss' ? 'A' : c.previousOutcome === null ? null : 'B'),
  },
  {
    id: 'late-session',
    question: 'Les parties tardives d’une session sont-elles moins précises ?',
    groupA: '3e partie et plus',
    groupB: '1re et 2e',
    split: (_, c) => (c.indexInSession >= 2 ? 'A' : 'B'),
  },
  {
    id: 'night',
    question: 'Joue-t-il moins bien la nuit ?',
    groupA: 'Nuit (23h à 5h UTC)',
    groupB: 'Autres heures',
    split: v => (v.hourUtc === null ? null : v.hourUtc >= 23 || v.hourUtc < 5 ? 'A' : 'B'),
  },
  {
    id: 'stronger-opponent',
    question: 'Face à plus fort, la précision change-t-elle ?',
    groupA: 'Adversaire plus fort',
    groupB: 'Adversaire plus faible',
    split: v =>
      v.opponentRating === null || v.playerRating === null
        ? null
        : v.opponentRating > v.playerRating
          ? 'A'
          : 'B',
  },
]

export interface Finding {
  readonly id: string
  readonly question: string
  readonly groupA: string
  readonly groupB: string
  readonly comparison: Comparison | null
  readonly adjustedP: number | null
  readonly status: 'robust' | 'exploratory' | 'insufficient'
  readonly caveat: string
}

export const runResearch = (views: readonly ChessGameView[]): Finding[] => {
  const sessions = assignSessions(views)
  const raw = HYPOTHESES.map(h => {
    const a: number[] = []
    const b: number[] = []
    for (const view of views) {
      const accuracy = gameAccuracy(view)
      const session = sessions.get(view.id)
      if (accuracy === null) continue
      const group = h.split(view, {
        indexInSession: session?.indexInSession ?? 0,
        previousOutcome: session?.previousOutcome ?? null,
      })
      if (group === 'A') a.push(accuracy)
      if (group === 'B') b.push(accuracy)
    }
    return { h, comparison: compareMeans(a, b) }
  })
  const tested = raw.filter(r => r.comparison !== null)
  const adjusted = benjaminiHochberg(tested.map(r => r.comparison?.pValue ?? 1))
  return raw.map(({ h, comparison }) => {
    const index = tested.findIndex(r => r.h.id === h.id)
    const adjustedP = index === -1 ? null : (adjusted[index] ?? null)
    const status: Finding['status'] =
      comparison === null
        ? 'insufficient'
        : adjustedP !== null &&
            adjustedP < 0.05 &&
            Math.abs(comparison.effectSize) >= 0.2 &&
            comparison.nA >= 15 &&
            comparison.nB >= 15
          ? 'robust'
          : 'exploratory'
    return {
      id: h.id,
      question: h.question,
      groupA: h.groupA,
      groupB: h.groupB,
      comparison,
      adjustedP,
      status,
      caveat: 'Parties non indépendantes (sessions, adversaires). Corrélation, pas causalité.',
    }
  })
}
