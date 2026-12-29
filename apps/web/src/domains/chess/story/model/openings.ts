import type { ChessStoryRepertoire, ChessStoryScore } from '@finance-os/chess/story-contract'
import { formatPercent, frenchSan, plural } from './format'
import { type Vein, veinLine } from './veins'

/** What the page says of an opening line or family. */

/** Below this many games, a line is only a hint. */
const MIN_GAMES = 40

/** `1. e4 c6 2. Cf3 d5` */
export const moveLine = (vein: Vein) =>
  veinLine(vein)
    .map(({ node }, index) => `${index % 2 ? '' : `${index / 2 + 1}. `}${frenchSan(node.san)}`)
    .join(' ')

const figuresOf = ({ games, score }: ChessStoryScore) =>
  `${plural(games, 'partie')}${score === null ? '' : `, ${formatPercent(score)} des points`}.`

export const describeVein = (vein: Vein, average: ChessStoryScore) => {
  const { score } = vein.node
  const gap = (score.score ?? 0) - (average.score ?? 0)
  const verdict =
    score.games < MIN_GAMES
      ? 'Encore peu de parties.'
      : Math.abs(gap) < (score.error ?? 0)
        ? 'Dans ta moyenne.'
        : gap > 0
          ? 'Une ligne à garder.'
          : 'Une ligne à travailler.'
  return { figures: figuresOf(score), verdict }
}

export const describeFamily = ({ score }: ChessStoryRepertoire['families'][number]) => {
  if (score.score === null || score.expected === null) return figuresOf(score)
  const gap = score.score - score.expected
  const verdict =
    Math.abs(gap) < (score.error ?? 0)
      ? 'L’écart peut être du hasard.'
      : gap > 0
        ? 'Elle te réussit.'
        : 'Elle te coûte des points.'
  return `${figuresOf(score)} Face à ces adversaires, on attendait ${formatPercent(score.expected)}. ${verdict}`
}
