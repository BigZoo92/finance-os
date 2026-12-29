import type { ChessStoryAdvice, ChessStoryDto } from '../contracts/story'
import { mean } from '../stats'
import { points, scoreOf, type StoryView, streakGroups } from './window'

/**
 * Plain advice drawn from the story figures. A rule stays silent when its figure cannot be
 * computed or a group is too small.
 */

const MIN_GROUP = 12
const SOLID_GROUP = 30
const SOLID_CASES = 100
const Z_THRESHOLD = 1.96
const FAMILY_MIN = 20
const TEMPO_MOVES = 20
const TEMPO_MIN_GAP = 0.05

const resultOf = (views: readonly StoryView[]) =>
  mean(views.map((view): number => points(view.outcome))) ?? 0

/** Two-proportion z test on the mean results of two groups. */
const compare = (a: readonly StoryView[], b: readonly StoryView[]) => {
  const pooled = resultOf([...a, ...b])
  const spread = Math.sqrt(pooled * (1 - pooled) * (1 / a.length + 1 / b.length))
  const z = spread === 0 ? 0 : Math.abs(resultOf(a) - resultOf(b)) / spread
  const solid = z > Z_THRESHOLD && a.length >= SOLID_GROUP && b.length >= SOLID_GROUP
  return solid ? ('solid' as const) : ('tentative' as const)
}

const shareConfidence = (cases: number) => (cases >= SOLID_CASES ? 'solid' : 'tentative')

const percent = (value: number) => `${Math.round(value * 100)} %`

const backRank = ({ suffered }: ChessStoryDto['mates']): ChessStoryAdvice | null => {
  if (suffered.total < MIN_GROUP || suffered.backRank === 0) return null
  return {
    id: 'back-rank',
    title: 'Ouvre une fenêtre à ton roi',
    figure: String(suffered.backRank),
    detail: `de tes ${suffered.total} mats reçus arrivent par la dernière rangée. Joue h3 ou h6 avant de lancer tes tours.`,
    confidence: shareConfidence(suffered.total),
    games: suffered.total,
  }
}

const missedMate = (missed: ChessStoryDto['missedMates']): ChessStoryAdvice | null => {
  if (missed.games < MIN_GROUP) return null
  return {
    id: 'missed-mate',
    title: 'Regarde les échecs',
    figure: String(missed.games),
    detail: `parties où un mat en un coup t'a échappé, dont ${missed.lost + missed.drawn} que tu n'as pas gagnées.`,
    confidence: shareConfidence(missed.games),
    games: missed.games,
  }
}

const kingShield = ({ suffered }: ChessStoryDto['mates']): ChessStoryAdvice | null => {
  const [castled] = suffered.squares
    .filter(entry => entry.castled > 0 && /^[abcgh][18]$/.test(entry.square))
    .sort((a, b) => b.castled - a.castled)
  if (!castled || castled.count < MIN_GROUP || castled.queenContact === 0) return null
  const [file, rank] = castled.square
  const shieldRank = rank === '8' ? '7' : '2'
  const [first, second] = file === 'g' || file === 'h' ? ['g', 'h'] : ['b', 'c']
  return {
    id: 'king-shield',
    title: `Garde ${first}${shieldRank} et ${second}${shieldRank}`,
    figure: percent(castled.queenContact / castled.count),
    detail: `des ${castled.count} mats reçus sur ${castled.square} viennent d'une dame collée à ton roi.`,
    confidence: shareConfidence(castled.count),
    games: castled.count,
  }
}

const afterLoss = (sessions: readonly StoryView[][]): ChessStoryAdvice | null => {
  const [fresh, one, more] = streakGroups(sessions, 'loss')
  const beaten = [...one, ...more]
  if (fresh.length < MIN_GROUP || beaten.length < MIN_GROUP) return null
  if (resultOf(beaten) >= resultOf(fresh)) return null
  return {
    id: 'after-loss',
    title: 'Après une défaite, lève-toi',
    figure: percent(resultOf(beaten)),
    detail: `de score juste après une défaite, contre ${percent(resultOf(fresh))} sinon. Fais une pause avant de relancer.`,
    confidence: compare(beaten, fresh),
    games: beaten.length,
  }
}

const opening = (openings: ChessStoryDto['openings']): ChessStoryAdvice | null => {
  const [worst] = [openings.white, openings.black]
    .flatMap(side => side.families)
    .flatMap(({ name, score }) => {
      if (score.games < FAMILY_MIN || score.score === null || score.expected === null) return []
      const deficit = score.expected - score.score
      // A single group against its Elo expectation: its standard error decides significance.
      return deficit > Z_THRESHOLD * (score.error ?? 0)
        ? [{ name, deficit, games: score.games, score: score.score, expected: score.expected }]
        : []
    })
    .sort((a, b) => b.deficit - a.deficit)
  if (!worst) return null
  return {
    id: 'opening',
    title: `Ouverture à revoir : ${worst.name}`,
    figure: `${Math.round(worst.deficit * 100)} pts`,
    detail: `de retard sur ce que ton Elo annonce : ${percent(worst.score)} de score pour ${percent(worst.expected)} attendus.`,
    confidence: worst.games >= SOLID_GROUP ? 'solid' : 'tentative',
    games: worst.games,
  }
}

const TEMPO_BUCKETS = [
  { from: 0, label: 'moins de 2 minutes' },
  { from: 2, label: 'de 2 à 3 minutes' },
  { from: 3, label: 'de 3 à 5 minutes' },
  { from: 5, label: '5 minutes et plus' },
] as const

/** Minutes spent on the first own moves, null when a clock is missing or the game is short. */
const openingMinutes = (view: StoryView): number | null => {
  const own = view.moves.filter(move => move.isPlayer).slice(0, TEMPO_MOVES)
  if (own.length < TEMPO_MOVES) return null
  let total = 0
  for (const move of own) {
    if (move.spentMs === null) return null
    total += move.spentMs
  }
  return total / 60_000
}

const openingTempo = (views: readonly StoryView[]): ChessStoryAdvice | null => {
  const groups = TEMPO_BUCKETS.map(bucket => ({ ...bucket, views: [] as StoryView[] }))
  for (const view of views) {
    if (view.timeClass !== 'rapid') continue
    const minutes = openingMinutes(view)
    if (minutes === null) continue
    groups
      .filter(group => minutes >= group.from)
      .at(-1)
      ?.views.push(view)
  }
  const ranked = groups
    .filter(group => group.views.length >= MIN_GROUP)
    .sort((a, b) => (scoreOf(b.views).score ?? 0) - (scoreOf(a.views).score ?? 0))
  const best = ranked[0]
  const worst = ranked.at(-1)
  if (!best || !worst) return null
  const gap = resultOf(best.views) - resultOf(worst.views)
  if (gap < TEMPO_MIN_GAP) return null
  return {
    id: 'opening-tempo',
    title: "Dose ton temps dans l'ouverture",
    figure: `${Math.round(gap * 100)} pts`,
    detail: `de score en plus en rapide quand tes 20 premiers coups te prennent ${best.label} plutôt que ${worst.label}.`,
    // Best against worst of four groups: picking the extremes voids the two-group test.
    confidence: 'tentative',
    games: best.views.length + worst.views.length,
  }
}

export const adviceOf = (
  story: Pick<ChessStoryDto, 'mates' | 'missedMates' | 'openings'>,
  views: readonly StoryView[],
  sessions: readonly StoryView[][]
): ChessStoryAdvice[] =>
  [
    backRank(story.mates),
    missedMate(story.missedMates),
    kingShield(story.mates),
    afterLoss(sessions),
    opening(story.openings),
    openingTempo(views),
  ]
    .filter(advice => advice !== null)
    .sort((a, b) => Number(b.confidence === 'solid') - Number(a.confidence === 'solid'))
    .slice(0, 6)
