import { describe, expect, it, vi } from 'vitest'
import { createDirector, createTimeline, type DirectorHooks, passageBlend } from './director'

const FRAME = 1 / 60

const createHooks = () =>
  ({
    onEnter: vi.fn(),
    onDepart: vi.fn(),
    onReveal: vi.fn(),
    onHide: vi.fn(),
    onHeading: vi.fn(),
    onSettle: vi.fn(),
  }) satisfies DirectorHooks

const run = (director: ReturnType<typeof createDirector>, at: number, seconds: number) => {
  for (let elapsed = 0; elapsed < seconds; elapsed += FRAME) director.step(at, FRAME)
}

describe('createTimeline', () => {
  const timeline = createTimeline([1, 2, 1])

  it('locates a position inside a scene and clamps both ends', () => {
    expect(timeline.locate(-3)).toEqual({ scene: 0, progress: 0 })
    expect(timeline.locate(2)).toEqual({ scene: 1, progress: 0.5 })
    expect(timeline.locate(99).scene).toBe(2)
  })

  it('gives back the scroll position of a point in a scene', () => {
    expect(timeline.positionOf(1, 0.5)).toBe(2)
    expect(timeline.total).toBe(4)
  })
})

describe('createDirector', () => {
  it('starts on the restored scene without a passage', () => {
    const hooks = createHooks()
    const director = createDirector({ lengths: [1, 1, 1], hooks })
    director.settle(1.5)
    expect(director.scene).toBe(1)
    expect(director.passage).toBeNull()
    expect(director.progress(0)).toBe(1)
    expect(hooks.onReveal).toHaveBeenCalledExactlyOnceWith(1)
  })

  it('ignores a scroll that barely crosses the boundary', () => {
    const director = createDirector({ lengths: [1, 1] })
    director.settle(0.9)
    director.step(1.02, FRAME)
    expect(director.passage).toBeNull()
  })

  it('plays a passage in time and settles on the next scene', () => {
    const hooks = createHooks()
    const director = createDirector({ lengths: [1, 1], hooks })
    director.settle(0.5)
    director.step(1.2, FRAME)
    expect(director.passage).toMatchObject({ from: 0, to: 1, kind: 0, revealed: false })
    expect(director.scene).toBe(0)
    expect(director.heading).toBe(1)
    run(director, 1.2, 2)
    expect(director.passage).toBeNull()
    expect(director.scene).toBe(1)
    expect(hooks.onHide).toHaveBeenCalledWith(0)
    expect(hooks.onReveal).toHaveBeenLastCalledWith(1)
    expect(hooks.onSettle).toHaveBeenLastCalledWith(1)
  })

  it('turns back midway and keeps the photographed scene', () => {
    const hooks = createHooks()
    const director = createDirector({ lengths: [1, 1], hooks })
    director.settle(0.5)
    run(director, 1.2, 0.2)
    const before = director.passage?.t ?? 0
    director.step(0.5, FRAME)
    expect(director.passage).toMatchObject({ from: 1, to: 0, snapshot: 0 })
    expect(director.passage?.t).toBeGreaterThan(1 - before - 0.01)
    expect(director.heading).toBe(0)
    run(director, 0.5, 2)
    expect(director.scene).toBe(0)
  })

  it('follows a jump to a further scene while the passage has barely started', () => {
    const hooks = createHooks()
    const director = createDirector({ lengths: [1, 1, 1, 1], hooks })
    director.settle(0.5)
    director.step(1.2, FRAME)
    director.step(3.5, FRAME)
    expect(director.passage).toMatchObject({ from: 0, to: 3, kind: 2 })
    expect(hooks.onHide).toHaveBeenCalledWith(1)
    run(director, 3.5, 2)
    expect(director.scene).toBe(3)
  })

  it('shortens the passage when the gesture is violent', () => {
    const secondsToSettle = (step: number) => {
      const director = createDirector({ lengths: [1, 1] })
      director.settle(0)
      let at = 0
      while (at < 1.4) {
        at = Math.min(1.4, at + step)
        director.step(at, FRAME)
      }
      let seconds = 0
      while (director.scene === 0) {
        director.step(1.4, FRAME)
        seconds += FRAME
      }
      return seconds
    }
    expect(secondsToSettle(0.3)).toBeLessThan(secondsToSettle(0.01))
  })

  it('leans with the gesture and comes back to rest', () => {
    const director = createDirector({ lengths: [4, 1] })
    director.settle(0)
    for (let at = 0; at < 1; at += 0.1) director.step(at, FRAME)
    expect(director.lean).toBeGreaterThan(0.1)
    run(director, 1, 3)
    expect(Math.abs(director.lean)).toBeLessThan(0.01)
  })

  it('cuts without passage nor lean under reduced motion', () => {
    const hooks = createHooks()
    const director = createDirector({ lengths: [1, 1], reducedMotion: true, hooks })
    director.settle(0)
    director.step(1.5, FRAME)
    director.kick(10)
    director.step(1.5, FRAME)
    expect(director.scene).toBe(1)
    expect(director.passage).toBeNull()
    expect(director.lean).toBe(0)
    expect(hooks.onDepart).not.toHaveBeenCalled()
    expect(hooks.onReveal).toHaveBeenLastCalledWith(1)
  })
})

describe('passageBlend', () => {
  const passage = { snapshot: 1, kind: 1, power: 0, revealed: false }

  it('orders scenes and mirrors the amount when going back', () => {
    expect(passageBlend({ ...passage, from: 1, to: 2, t: 0 })).toMatchObject({
      low: 1,
      high: 2,
      amount: 0,
      snapshotSide: 1,
    })
    expect(passageBlend({ ...passage, from: 1, to: 0, t: 0 })).toMatchObject({
      low: 0,
      high: 1,
      amount: 1,
      snapshotSide: 2,
    })
  })
})
