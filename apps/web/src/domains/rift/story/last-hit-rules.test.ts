import { describe, expect, it } from 'vitest'
import {
  GAME_SECONDS,
  type LastHitGame,
  MINION_GOLD,
  type Minion,
  newLastHitGame,
  playLastHit,
  STRIKE_DAMAGE,
  weakestMinion,
} from './last-hit-rules'

const minion = (patch: Partial<Minion> = {}): Minion => ({
  id: 1,
  kind: 'melee',
  x: 0.5,
  lane: 0,
  speed: 0.2,
  stopsAt: 0.5,
  health: 300,
  nextBlow: 1,
  fallen: null,
  shock: 0,
  ...patch,
})
const gameWith = (...minions: Minion[]): LastHitGame => ({
  ...newLastHitGame(),
  nextArrival: 99,
  minions,
})
const middle = () => 0.5
const tick = (game: LastHitGame, dt: number) =>
  playLastHit(game, { type: 'tick', dt, random: middle })
const strike = (game: LastHitGame, id = 1) => playLastHit(game, { type: 'strike', minion: id })

describe('striking a minion', () => {
  it('earns its gold when one hit is enough', () => {
    const after = strike(gameWith(minion({ health: STRIKE_DAMAGE })))
    expect(after).toMatchObject({ hits: 1, gold: MINION_GOLD.melee })
    expect(after.events).toMatchObject([{ outcome: 'earned', gold: MINION_GOLD.melee }])
  })

  it('pays a caster less than a melee minion', () => {
    const after = strike(gameWith(minion({ kind: 'caster', health: 10 })))
    expect(after.gold).toBe(MINION_GOLD.caster)
    expect(MINION_GOLD.caster).toBeLessThan(MINION_GOLD.melee)
  })

  it('only hurts it when the hit comes too early', () => {
    const after = strike(gameWith(minion({ health: STRIKE_DAMAGE + 1 })))
    expect(after).toMatchObject({ hits: 0, gold: 0, minions: [{ health: 1, fallen: null }] })
    expect(after.events).toMatchObject([{ outcome: 'early' }])
  })

  it('never pays twice for the same minion', () => {
    const once = strike(gameWith(minion({ health: 10 })))
    expect(strike(once)).toMatchObject({ hits: 1, gold: MINION_GOLD.melee, events: [] })
  })
})

describe('letting time go', () => {
  it('loses the gold of a minion that falls alone', () => {
    const after = tick(gameWith(minion({ health: 5, nextBlow: 0.01 })), 0.02)
    expect(after).toMatchObject({ hits: 0, gold: 0 })
    expect(after.events).toMatchObject([{ outcome: 'missed' }])
  })

  it('sends a first minion at once and counts it', () => {
    expect(tick(newLastHitGame(), 0.02)).toMatchObject({ seen: 1, minions: [{ id: 1 }] })
  })

  it('stops after thirty seconds and ignores later strikes', () => {
    const over = tick({ ...gameWith(minion({ health: 10 })), elapsed: GAME_SECONDS - 0.01 }, 0.02)
    expect(over.isOver).toBe(true)
    expect(strike(over)).toBe(over)
  })
})

it('aims a keyboard strike at the weakest standing minion', () => {
  const game = gameWith(
    minion({ id: 1, health: 200 }),
    minion({ id: 2, health: 0, fallen: 0.1 }),
    minion({ id: 3, health: 80 })
  )
  expect(weakestMinion(game)?.id).toBe(3)
  expect(weakestMinion(newLastHitGame())).toBeNull()
})
