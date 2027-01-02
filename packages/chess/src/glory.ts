import type { ChessGameView } from './game-view'
import { gameAccuracy } from './game-view'

/**
 * Hall of Glory: best games, comebacks, sacrifices and upsets, plus deterministic
 * SVG posters. Posters contain only public game facts (players' public handles,
 * date, result, opening, accuracy) and never private notes or journal content.
 */

export type GloryKind = 'best' | 'comeback' | 'sacrifice' | 'upset'

export interface GloryEntry {
  readonly kind: GloryKind
  readonly gameId: string
  readonly title: string
  readonly detail: string
  readonly score: number
}

const PIECE_VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 }

export const hallOfGlory = (views: readonly ChessGameView[]): GloryEntry[] => {
  const wins = views.filter(view => view.outcome === 'win')
  const entries: GloryEntry[] = []
  for (const view of wins) {
    const accuracy = gameAccuracy(view)
    if (accuracy !== null && view.moves.length >= 30) {
      entries.push({
        kind: 'best',
        gameId: view.id,
        title: 'Partie de référence',
        detail: `Précision ${accuracy.toFixed(1)}`,
        score: accuracy,
      })
    }
    const lowest = Math.min(
      ...view.moves
        .filter(m => m.esAfter !== null)
        .map(m => (m.isPlayer ? (m.esAfter ?? 1) : 1 - (m.esAfter ?? 0)))
    )
    if (Number.isFinite(lowest) && lowest <= 0.2) {
      entries.push({
        kind: 'comeback',
        gameId: view.id,
        title: 'Remontée',
        detail: `Espérance tombée à ${Math.round(lowest * 100)} %`,
        score: 1 - lowest,
      })
    }
    for (const move of view.moves) {
      if (!move.isPlayer || move.capture === null || move.esLoss === null) continue
      // A capture that gives up more material than it takes while keeping the evaluation.
      const given = PIECE_VALUE[move.piece] ?? 0
      const taken = PIECE_VALUE[move.capture] ?? 0
      const next = view.moves[move.ply]
      if (given - taken >= 2 && move.esLoss < 0.03 && next?.capture === move.piece) {
        entries.push({
          kind: 'sacrifice',
          gameId: view.id,
          title: 'Sacrifice',
          detail: `${move.san} au coup ${Math.ceil(move.ply / 2)}`,
          score: given - taken,
        })
        break
      }
    }
    if (
      view.playerRating !== null &&
      view.opponentRating !== null &&
      view.opponentRating - view.playerRating >= 100
    ) {
      entries.push({
        kind: 'upset',
        gameId: view.id,
        title: 'Exploit',
        detail: `Victoire contre +${view.opponentRating - view.playerRating} Elo`,
        score: view.opponentRating - view.playerRating,
      })
    }
  }
  return entries.sort((a, b) => a.kind.localeCompare(b.kind) || b.score - a.score)
}

const escapeXml = (text: string) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

/**
 * Deterministic poster: the evaluation curve of the game as a monochrome line on an
 * obsidian field. Same input, same bytes.
 */
export const posterSvg = (view: ChessGameView, entry?: GloryEntry): string => {
  const width = 600
  const height = 800
  const curve = view.moves
    .map((move, index) => {
      const es = move.esAfter === null ? 0.5 : move.isPlayer ? move.esAfter : 1 - move.esAfter
      const x = 60 + (index / Math.max(1, view.moves.length - 1)) * 480
      const y = 520 - es * 320
      return `${index === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`
    })
    .join(' ')
  const accuracy = gameAccuracy(view)
  const lines = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    '<rect width="600" height="800" fill="#0b0c0e"/>',
    '<line x1="60" y1="360" x2="540" y2="360" stroke="#3a3d42" stroke-dasharray="2 6"/>',
    `<path d="${curve}" fill="none" stroke="#efe9dc" stroke-width="2"/>`,
    `<text x="60" y="110" fill="#efe9dc" font-family="Geist, sans-serif" font-size="34">${escapeXml(entry?.title ?? 'CHESS LAB')}</text>`,
    `<text x="60" y="150" fill="#a9a399" font-family="Geist Mono, monospace" font-size="16">${escapeXml(`${view.player} vs ${view.opponent}`)}</text>`,
    `<text x="60" y="620" fill="#a9a399" font-family="Geist Mono, monospace" font-size="14">${escapeXml(view.opening.name)}</text>`,
    `<text x="60" y="650" fill="#a9a399" font-family="Geist Mono, monospace" font-size="14">${escapeXml(`${view.date ?? 'date inconnue'}  ${view.result}`)}</text>`,
    `<text x="60" y="680" fill="#a9a399" font-family="Geist Mono, monospace" font-size="14">${escapeXml(accuracy === null ? 'Précision indisponible' : `Précision CHESS LAB ${accuracy.toFixed(1)}`)}</text>`,
    `<text x="60" y="740" fill="#5d6067" font-family="Geist Mono, monospace" font-size="11">${escapeXml(view.source === 'showcase' ? 'Partie synthétique de démonstration' : 'Analyse moteur, méthode CHESS LAB')}</text>`,
    '</svg>',
  ]
  return lines.join('')
}
