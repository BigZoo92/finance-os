import { applyFilter, summarize } from './collection'
import { computeDna } from './dna'
import type { ChessGameView } from './game-view'
import { gameAccuracy } from './game-view'
import { circadianProfile, tiltIndicator } from './mind-lab'
import { MOTIF_LABELS, museumPieces, recurringMistakeGraph } from './museum'
import { retrospectives } from './time-machine'

/**
 * Evidence-first coach. Every answer is computed deterministically from the games,
 * cites the games (and plies) it rests on, states n and its limits, and never
 * calls a model. An optional owner-only LLM rewording can sit on top later; it is
 * off by default and must never add facts.
 */

export type CoachQuestionId =
  | 'recurring-mistakes'
  | 'best-moment'
  | 'weakest-opening'
  | 'clock'
  | 'conversion'
  | 'after-loss'
  | 'progress'
  | 'focus'

export const COACH_QUESTIONS: readonly {
  readonly id: CoachQuestionId
  readonly question: string
}[] = [
  { id: 'recurring-mistakes', question: 'Quelles erreurs reviennent le plus ?' },
  { id: 'best-moment', question: 'À quel moment de la journée je joue le mieux ?' },
  { id: 'weakest-opening', question: 'Quelle ouverture me réussit le moins ?' },
  { id: 'clock', question: 'Est-ce que je gère bien ma pendule ?' },
  { id: 'conversion', question: 'Est-ce que je convertis mes avantages ?' },
  { id: 'after-loss', question: 'Est-ce que je joue moins bien après une défaite ?' },
  { id: 'progress', question: 'Comment ai-je progressé ?' },
  { id: 'focus', question: 'Que travailler en priorité ?' },
]

export interface CoachEvidence {
  readonly gameId: string
  readonly ply?: number
}

export interface CoachAnswer {
  readonly id: CoachQuestionId
  readonly question: string
  readonly answer: string
  readonly evidence: readonly CoachEvidence[]
  readonly n: number
  readonly limits: string
  readonly source: 'computed'
}

const pct = (value: number) => `${Math.round(value * 100)} %`

export const answerQuestion = (
  views: readonly ChessGameView[],
  id: CoachQuestionId
): CoachAnswer => {
  const question = COACH_QUESTIONS.find(q => q.id === id)?.question ?? id
  const base = { id, question, source: 'computed' as const }
  switch (id) {
    case 'recurring-mistakes': {
      const pieces = museumPieces(views)
      const graph = recurringMistakeGraph(pieces)
      const top = [...graph.nodes].sort((a, b) => b.count - a.count).slice(0, 2)
      if (top.length === 0)
        return {
          ...base,
          answer: 'Aucune erreur analysée pour l’instant.',
          evidence: [],
          n: 0,
          limits: 'Il faut des parties analysées par le moteur.',
        }
      return {
        ...base,
        answer: `Motif le plus fréquent : ${top[0]?.label} (${top[0]?.count} fois)${top[1] ? `, puis ${top[1].label} (${top[1].count})` : ''}.`,
        evidence: pieces
          .filter(p => p.motif === top[0]?.motif)
          .slice(0, 5)
          .map(p => ({ gameId: p.gameId, ply: p.ply })),
        n: pieces.length,
        limits: 'Motifs classés par heuristiques sur la meilleure réponse moteur.',
      }
    }
    case 'best-moment': {
      const rows = circadianProfile(views).filter(r => r.adjustedAccuracy !== null && r.n >= 5)
      const best = [...rows].sort(
        (a, b) => (b.adjustedAccuracy ?? 0) - (a.adjustedAccuracy ?? 0)
      )[0]
      if (!best)
        return {
          ...base,
          answer: 'Pas assez de parties par créneau horaire.',
          evidence: [],
          n: 0,
          limits: 'Au moins 5 parties par créneau.',
        }
      return {
        ...base,
        answer: `Créneau le plus précis : ${best.label} (précision ajustée ${best.adjustedAccuracy?.toFixed(1)} sur ${best.n} parties).`,
        evidence: views
          .filter(v => v.hourUtc !== null && best.hours.includes(v.hourUtc))
          .slice(0, 5)
          .map(v => ({ gameId: v.id })),
        n: best.n,
        limits: 'Heures UTC. Ajusté sur la cadence, pas sur la fatigue ni l’adversaire.',
      }
    }
    case 'weakest-opening': {
      const families = [...new Set(views.map(v => v.opening.name))]
        .map(name => {
          const list = views.filter(v => v.opening.name === name)
          return { name, list, summary: summarize(list) }
        })
        .filter(f => f.list.length >= 4 && f.summary.score !== null)
        .sort((a, b) => (a.summary.score ?? 0) - (b.summary.score ?? 0))
      const worst = families[0]
      if (!worst)
        return {
          ...base,
          answer: 'Aucune ouverture jouée au moins 4 fois.',
          evidence: [],
          n: 0,
          limits: 'Seuil de 4 parties par ouverture.',
        }
      return {
        ...base,
        answer: `${worst.name} : score ${pct(worst.summary.score ?? 0)} sur ${worst.list.length} parties.`,
        evidence: worst.list.slice(0, 5).map(v => ({ gameId: v.id })),
        n: worst.list.length,
        limits: 'Le score dépend aussi du niveau des adversaires rencontrés.',
      }
    }
    case 'clock': {
      const clock = computeDna(views).find(d => d.id === 'clock')
      const flagged = views.filter(
        v => v.outcome === 'loss' && (v.terminationText ?? '').includes('on time')
      )
      return {
        ...base,
        answer:
          clock?.value === null || clock === undefined
            ? 'Pendules absentes ou trop peu nombreuses.'
            : `Maîtrise de la pendule ${clock.value.toFixed(0)} sur 100. Défaites au temps : ${flagged.length}.`,
        evidence: flagged.slice(0, 5).map(v => ({ gameId: v.id })),
        n: clock?.n ?? 0,
        limits: clock?.limits ?? '',
      }
    }
    case 'conversion': {
      const dimension = computeDna(views).find(d => d.id === 'conversion')
      return {
        ...base,
        answer:
          dimension?.value == null
            ? 'Trop peu de positions gagnantes pour conclure.'
            : `${dimension.value.toFixed(0)} % des positions gagnantes (espérance ≥ 85 %) ont été converties.`,
        evidence: (dimension?.evidenceGameIds ?? []).slice(0, 5).map(gameId => ({ gameId })),
        n: dimension?.n ?? 0,
        limits: dimension?.limits ?? '',
      }
    }
    case 'after-loss': {
      const tilt = tiltIndicator(views)
      const c = tilt.comparison
      return {
        ...base,
        answer:
          c === null
            ? 'Pas assez de parties enchaînées après une défaite.'
            : `Après une défaite, la précision moyenne est ${c.difference >= 0 ? 'supérieure' : 'inférieure'} de ${Math.abs(c.difference).toFixed(1)} point (g = ${c.effectSize.toFixed(2)}, intervalle ${c.interval.low.toFixed(1)} à ${c.interval.high.toFixed(1)}).`,
        evidence: tilt.afterLossGameIds.slice(0, 5).map(gameId => ({ gameId })),
        n: c === null ? 0 : c.nA + c.nB,
        limits: tilt.limits,
      }
    }
    case 'progress': {
      const months = retrospectives(views).filter(m => m.accuracy !== null)
      const first = months[0]
      const last = months.at(-1)
      if (!first || !last || first === last)
        return {
          ...base,
          answer: 'Il faut au moins deux mois de parties.',
          evidence: [],
          n: months.length,
          limits: '',
        }
      return {
        ...base,
        answer: `Précision ${first.accuracy?.toFixed(1)} en ${first.month}, ${last.accuracy?.toFixed(1)} en ${last.month}. Classement ${first.ratingStart ?? '?'} puis ${last.ratingEnd ?? '?'}.`,
        evidence: views
          .filter(v => v.date?.startsWith(last.month))
          .slice(0, 5)
          .map(v => ({ gameId: v.id })),
        n: views.length,
        limits: 'Moyennes mensuelles, sensibles au nombre de parties du mois.',
      }
    }
    case 'focus': {
      const dims = computeDna(views)
        .filter(d => d.value !== null)
        .sort((a, b) => (a.value ?? 0) - (b.value ?? 0))
      const weakest = dims[0]
      const pieces = museumPieces(applyFilter(views, {}))
      const motif = recurringMistakeGraph(pieces).nodes.sort((a, b) => b.count - a.count)[0]
      return {
        ...base,
        answer: weakest
          ? `Dimension la plus basse : ${weakest.label} (${weakest.value?.toFixed(0)}).${motif ? ` Exercices conseillés : ${MOTIF_LABELS[motif.motif]}.` : ''}`
          : 'Pas encore assez de données.',
        evidence: (weakest?.evidenceGameIds ?? []).slice(0, 5).map(gameId => ({ gameId })),
        n: weakest?.n ?? 0,
        limits: weakest?.limits ?? '',
      }
    }
  }
}

export const answerAll = (views: readonly ChessGameView[]) =>
  COACH_QUESTIONS.map(q => answerQuestion(views, q.id))

export const bestGames = (views: readonly ChessGameView[], limit = 5) =>
  [...views]
    .map(view => ({ view, accuracy: gameAccuracy(view) }))
    .filter(row => row.accuracy !== null)
    .sort((a, b) => (b.accuracy ?? 0) - (a.accuracy ?? 0))
    .slice(0, limit)
