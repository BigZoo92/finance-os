import { mix } from '@/domains/shared/story/easing'

/**
 * Rules of the last-hit game, without any drawing. Minions lose health on their own: the
 * player earns the gold by striking when one hit is enough, and loses it when a minion falls
 * alone. Positions are shares of the screen, so a rotation of the phone keeps the game valid.
 */

export const GAME_SECONDS = 30
/** Damage of one strike: a minion at or below this health is ready. */
export const STRIKE_DAMAGE = 60
/** No minion arrives in the last seconds: it could not be played. */
const LAST_ARRIVAL = GAME_SECONDS - 5
const FALL_SECONDS = 0.4
const LANE_ENTRANCE = 0.05

export type MinionKind = 'melee' | 'caster'
const HEALTH: Record<MinionKind, number> = { melee: 300, caster: 210 }
export const MINION_GOLD: Record<MinionKind, number> = { melee: 21, caster: 14 }

export interface Minion {
  readonly id: number
  readonly kind: MinionKind
  /** Share of the width. */
  readonly x: number
  /** Distance to the middle of the lane, share of the height. */
  readonly lane: number
  readonly speed: number
  readonly stopsAt: number
  readonly health: number
  readonly nextBlow: number
  /** Seconds since it fell, null while it stands. */
  readonly fallen: number | null
  /** Shock of the last blow, 1 to 0. */
  readonly shock: number
}

export type LastHitOutcome = 'earned' | 'early' | 'missed'
export interface LastHitEvent {
  readonly outcome: LastHitOutcome
  readonly minion: Minion
  readonly gold: number
}

export interface LastHitGame {
  readonly elapsed: number
  readonly nextArrival: number
  readonly minions: readonly Minion[]
  readonly hits: number
  readonly seen: number
  readonly gold: number
  readonly isOver: boolean
  /** What the last action caused, for the words that fly over the lane. */
  readonly events: readonly LastHitEvent[]
}

export type LastHitAction =
  | { readonly type: 'tick'; readonly dt: number; readonly random: () => number }
  | { readonly type: 'strike'; readonly minion: number }

export const newLastHitGame = (): LastHitGame => ({
  elapsed: 0,
  nextArrival: 0,
  minions: [],
  hits: 0,
  seen: 0,
  gold: 0,
  isOver: false,
  events: [],
})

export const minionHealth = (kind: MinionKind) => HEALTH[kind]
export const isReady = ({ health, fallen }: Minion) => fallen === null && health <= STRIKE_DAMAGE

const arrive = (id: number, random: () => number): Minion => {
  const kind = id % 3 === 0 ? 'caster' : 'melee'
  return {
    id,
    kind,
    x: -0.03,
    lane: (random() - 0.5) * 0.2,
    speed: 0.16 + 0.05 * random(),
    stopsAt: 0.2 + 0.62 * random(),
    health: HEALTH[kind],
    nextBlow: 0.4,
    fallen: null,
    shock: 0,
  }
}

const advance = (minion: Minion, dt: number, random: () => number): Minion => {
  if (minion.fallen !== null) return { ...minion, fallen: minion.fallen + dt }
  const x = minion.x < minion.stopsAt ? minion.x + minion.speed * dt : minion.x
  const shock = Math.max(0, minion.shock - dt * 3)
  if (x <= LANE_ENTRANCE) return { ...minion, x, shock }
  const nextBlow = minion.nextBlow - dt
  if (nextBlow > 0) return { ...minion, x, shock, nextBlow }
  const health = minion.health - 14 - random() * 20
  return {
    ...minion,
    x,
    health,
    nextBlow: 0.32 + random() * 0.5,
    shock: 0.35,
    fallen: health <= 0 ? 0 : null,
  }
}

const tick = (game: LastHitGame, dt: number, random: () => number): LastHitGame => {
  const elapsed = game.elapsed + dt
  const moved = game.minions.map(minion => advance(minion, dt, random))
  const events = moved
    .filter((minion, index) => minion.fallen === 0 && game.minions[index]?.fallen === null)
    .map((minion): LastHitEvent => ({ outcome: 'missed', minion, gold: 0 }))
  const minions = moved.filter(({ fallen }) => fallen === null || fallen <= FALL_SECONDS)
  const isArrival = game.nextArrival - dt <= 0 && elapsed < LAST_ARRIVAL
  const seen = game.seen + (isArrival ? 1 : 0)
  if (isArrival) minions.push(arrive(seen, random))
  return {
    ...game,
    elapsed,
    seen,
    minions,
    events,
    nextArrival: isArrival ? mix(1.25, 0.78, elapsed / GAME_SECONDS) : game.nextArrival - dt,
    isOver: elapsed >= GAME_SECONDS || (elapsed > LAST_ARRIVAL && minions.length === 0),
  }
}

const strike = (game: LastHitGame, id: number): LastHitGame => {
  const target = game.minions.find(minion => minion.id === id)
  if (!target || target.fallen !== null) return { ...game, events: [] }
  const isEarned = isReady(target)
  const struck: Minion = {
    ...target,
    health: Math.max(0, target.health - STRIKE_DAMAGE),
    fallen: isEarned ? 0 : null,
    shock: 1,
  }
  const gold = isEarned ? MINION_GOLD[target.kind] : 0
  return {
    ...game,
    minions: game.minions.map(minion => (minion.id === id ? struck : minion)),
    hits: game.hits + (isEarned ? 1 : 0),
    gold: game.gold + gold,
    events: [{ outcome: isEarned ? 'earned' : 'early', minion: struck, gold }],
  }
}

export const playLastHit = (game: LastHitGame, action: LastHitAction): LastHitGame => {
  if (game.isOver) return game
  return action.type === 'tick' ? tick(game, action.dt, action.random) : strike(game, action.minion)
}

/** Standing minion closest to falling, for a strike without a pointer. */
export const weakestMinion = ({ minions }: LastHitGame) =>
  minions.reduce<Minion | null>(
    (weakest, minion) =>
      minion.fallen === null && minion.x > 0 && minion.health < (weakest?.health ?? Infinity)
        ? minion
        : weakest,
    null
  )
