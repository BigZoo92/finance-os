import { MIN_N, quantile, type SampleStatus, sampleStatus, wilsonInterval } from '../core/stats'
/**
 * Statistical Twin and Multiverse (observational, non-causal).
 *
 * Twin matching at minute t: candidates are population games of the same role
 * that lasted longer than t. Preference order: same champion, then same primary
 * class, then the role, keeping the first level with at least `k` candidates.
 * Distance (documented scales):
 *   d² = (Δgold/1000)² + (Δxp/1000)² + ((kills − deaths) diff / 2)² + (Δteam gold/3000)²
 * The `k` nearest are the twins. Outcomes after t are their observed distributions.
 */
import type { ParticipantGame } from '../model'
import { championById } from '../static/champions'

export type TwinState = {
  minute: number
  goldDiff: number
  xpDiff: number
  killBalance: number
  teamGoldDiff: number
}

export const stateAt = (game: ParticipantGame, minute: number): TwinState | null => {
  if (game.goldDiff.length <= minute) return null
  return {
    minute,
    goldDiff: game.goldDiff[minute] ?? 0,
    xpDiff: game.xpDiff[minute] ?? 0,
    killBalance: (game.killsSeries[minute] ?? 0) - (game.deathsSeries[minute] ?? 0),
    teamGoldDiff: game.teamGoldDiff[minute] ?? 0,
  }
}

export const twinDistance = (left: TwinState, right: TwinState) =>
  Math.sqrt(
    ((left.goldDiff - right.goldDiff) / 1000) ** 2 +
      ((left.xpDiff - right.xpDiff) / 1000) ** 2 +
      ((left.killBalance - right.killBalance) / 2) ** 2 +
      ((left.teamGoldDiff - right.teamGoldDiff) / 3000) ** 2
  )

export type TwinBand = {
  minute: number
  p10: number
  p25: number
  p50: number
  p75: number
  p90: number
}

export type TwinResult = {
  status: SampleStatus
  minute: number
  matchLevel: 'champion' | 'class' | 'role'
  state: TwinState | null
  n: number
  meanDistance: number
  winRate: number | null
  wilson: { low: number; high: number }
  actualWin: boolean
  goldBands: TwinBand[]
  teamGoldBands: TwinBand[]
  actualGold: { minute: number; value: number }[]
  context: {
    twinPatches: Record<string, number>
    twinTiers: Record<string, number>
    targetPatch: string
    targetTier: string | null
  }
  twinMatchIds: string[]
  method: string
  limits: string[]
}

const bands = (
  games: readonly ParticipantGame[],
  from: number,
  horizon: number,
  pick: (g: ParticipantGame) => number[]
) => {
  const result: TwinBand[] = []
  for (let minute = from; minute <= from + horizon; minute += 1) {
    const values = games
      .filter(game => pick(game).length > minute)
      .map(game => pick(game)[minute] ?? 0)
    if (values.length < 5) break
    result.push({
      minute,
      p10: quantile(values, 0.1),
      p25: quantile(values, 0.25),
      p50: quantile(values, 0.5),
      p75: quantile(values, 0.75),
      p90: quantile(values, 0.9),
    })
  }
  return result
}

export const findTwins = (
  target: ParticipantGame,
  minute: number,
  population: readonly ParticipantGame[],
  options: { k?: number; horizon?: number } = {}
): TwinResult => {
  const k = options.k ?? 60
  const horizon = options.horizon ?? 15
  const state = stateAt(target, minute)
  const empty: TwinResult = {
    status: 'insufficient-sample',
    minute,
    matchLevel: 'role',
    state,
    n: 0,
    meanDistance: 0,
    winRate: null,
    wilson: { low: 0, high: 1 },
    actualWin: target.win,
    goldBands: [],
    teamGoldBands: [],
    actualGold: [],
    context: {
      twinPatches: {},
      twinTiers: {},
      targetPatch: target.patch,
      targetTier: target.rankTier,
    },
    twinMatchIds: [],
    method: TWIN_METHOD,
    limits: TWIN_LIMITS,
  }
  if (!state) return empty
  const { level, ranked } = rankTwins(target, state, minute, population, k)
  const twins = ranked.map(item => item.row)
  const wins = twins.filter(twin => twin.win).length
  const count = (values: (string | null)[]) => {
    const counts: Record<string, number> = {}
    for (const value of values) counts[value ?? 'inconnu'] = (counts[value ?? 'inconnu'] ?? 0) + 1
    return counts
  }
  return {
    ...empty,
    status: sampleStatus(twins.length, MIN_N.distribution),
    matchLevel: level,
    n: twins.length,
    meanDistance:
      ranked.length > 0 ? ranked.reduce((sum, item) => sum + item.distance, 0) / ranked.length : 0,
    winRate: twins.length > 0 ? wins / twins.length : null,
    wilson: wilsonInterval(wins, twins.length),
    goldBands: bands(twins, minute, horizon, game => game.goldDiff),
    teamGoldBands: bands(twins, minute, horizon, game => game.teamGoldDiff),
    actualGold: target.goldDiff
      .slice(minute, minute + horizon + 1)
      .map((value, offset) => ({ minute: minute + offset, value })),
    context: {
      twinPatches: count(twins.map(twin => twin.patch)),
      twinTiers: count(twins.map(twin => twin.rankTier)),
      targetPatch: target.patch,
      targetTier: target.rankTier,
    },
    twinMatchIds: twins.slice(0, 50).map(twin => twin.matchId),
  }
}

const rankTwins = (
  target: ParticipantGame,
  state: TwinState,
  minute: number,
  population: readonly ParticipantGame[],
  k: number
) => {
  const eligible = population.filter(
    row =>
      row.role === target.role && row.matchId !== target.matchId && row.goldDiff.length > minute
  )
  const primaryTag = championById(target.championId)?.tags[0]
  const levels: { level: TwinResult['matchLevel']; rows: ParticipantGame[] }[] = [
    { level: 'champion', rows: eligible.filter(row => row.championId === target.championId) },
    {
      level: 'class',
      rows: eligible.filter(row => championById(row.championId)?.tags[0] === primaryTag),
    },
    { level: 'role', rows: eligible },
  ]
  const chosen = levels.find(candidate => candidate.rows.length >= k) ?? levels[levels.length - 1]!
  const ranked = chosen.rows
    .map(row => ({ row, distance: twinDistance(state, stateAt(row, minute)!) }))
    .sort(
      (left, right) =>
        left.distance - right.distance ||
        left.row.matchId.localeCompare(right.row.matchId) ||
        left.row.teamId - right.row.teamId
    )
    .slice(0, k)
  return { level: chosen.level, ranked }
}

const TWIN_METHOD =
  'Parties de la population au même rôle, état comparable à la minute choisie (écart d’or, d’XP, bilan kills moins morts, or d’équipe). Les 60 plus proches.'
const TWIN_LIMITS = [
  'Les jumeaux partagent un état chiffré, pas la composition ni le contexte complet.',
  'Distribution observée : elle ne prédit pas votre partie.',
]

export type MultiverseBranch = {
  id: string
  label: string
  n: number
  winRate: number | null
  wilson: { low: number; high: number }
  status: SampleStatus
  children: MultiverseBranch[]
  exampleMatchIds: string[]
}

/**
 * Alternative Reality Lab / Decision Forest: among the twins, condition on what
 * happened in the next `window` minutes (own deaths, then team gold swing).
 * Branch win rates are conditional observations, explicitly NOT causal effects.
 */
export const multiverse = (
  target: ParticipantGame,
  minute: number,
  population: readonly ParticipantGame[],
  options: { window?: number; k?: number } = {}
) => {
  const window = options.window ?? 5
  const state = stateAt(target, minute)
  const twins = state
    ? rankTwins(target, state, minute, population, options.k ?? 200)
        .ranked.map(item => item.row)
        .filter(row => row.goldDiff.length > minute + window)
    : []
  const end = minute + window
  const branch = (
    id: string,
    label: string,
    rows: ParticipantGame[],
    children: MultiverseBranch[] = []
  ): MultiverseBranch => {
    const wins = rows.filter(row => row.win).length
    return {
      id,
      label,
      n: rows.length,
      winRate: rows.length > 0 ? wins / rows.length : null,
      wilson: wilsonInterval(wins, rows.length),
      status: sampleStatus(rows.length, MIN_N.comparison),
      children,
      exampleMatchIds: rows.slice(0, 5).map(row => row.matchId),
    }
  }
  const deathsIn = (row: ParticipantGame) =>
    (row.deathsSeries[end] ?? 0) - (row.deathsSeries[minute] ?? 0)
  const swing = (row: ParticipantGame) =>
    (row.teamGoldDiff[end] ?? 0) - (row.teamGoldDiff[minute] ?? 0)
  const swingBranches = (prefix: string, rows: ParticipantGame[]) => [
    branch(
      `${prefix}-up`,
      'L’équipe gagne plus de 1 000 or d’avance',
      rows.filter(row => swing(row) > 1000)
    ),
    branch(
      `${prefix}-flat`,
      'Écart d’équipe stable',
      rows.filter(row => Math.abs(swing(row)) <= 1000)
    ),
    branch(
      `${prefix}-down`,
      'L’équipe perd plus de 1 000 or d’avance',
      rows.filter(row => swing(row) < -1000)
    ),
  ]
  const alive = twins.filter(row => deathsIn(row) === 0)
  const died = twins.filter(row => deathsIn(row) > 0)
  return {
    minute,
    window,
    twinsN: twins.length,
    root: branch('root', `Jumeaux à ${minute} min`, twins, [
      branch(
        'alive',
        `Aucune mort entre ${minute} et ${end} min`,
        alive,
        swingBranches('alive', alive)
      ),
      branch(
        'died',
        `Au moins une mort entre ${minute} et ${end} min`,
        died,
        swingBranches('died', died)
      ),
    ]),
    disclaimer:
      'Distributions conditionnelles observées. Une branche n’est pas un effet causal : les parties qui la suivent diffèrent aussi par d’autres facteurs.',
  }
}
