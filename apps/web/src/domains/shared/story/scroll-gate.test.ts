import { describe, expect, it } from 'vitest'
import { createTimeline } from './director'
import { createScrollGate } from './scroll-gate'

const FRAME = 1 / 60
const PASSAGE = 1

/** Replays deltas one per frame, a page turning for one second after each crossing. */
const createReader = (lengths: readonly number[], at = 0) => {
  const timeline = createTimeline(lengths)
  const gate = createScrollGate(timeline)
  let position = at
  let now = 0
  let turnedAt = Number.NEGATIVE_INFINITY
  const scene = () => timeline.locate(position).scene
  return {
    gate,
    scene,
    position: () => position,
    wait(seconds: number) {
      now += seconds
    },
    scroll(deltas: readonly number[]) {
      for (const delta of deltas) {
        now += FRAME
        const before = scene()
        position = gate.push({ position, delta, now, turning: now - turnedAt < PASSAGE })
        if (scene() !== before) turnedAt = now
      }
    },
  }
}
/** A trackpad flick: strong, then a long tail. About four screens in all. */
const flick = Array.from({ length: 90 }, (_, index) => 0.2 * 0.95 ** index)

describe('createScrollGate', () => {
  it('turns one page per flick, however strong', () => {
    const reader = createReader([1, 1, 1, 1])
    for (const expected of [1, 2, 3]) {
      reader.scroll(flick)
      expect(reader.scene()).toBe(expected)
      reader.wait(0.3)
    }
  })

  it('goes back one page per flick too', () => {
    const reader = createReader([1, 1, 1, 1], 3.5)
    reader.scroll(flick.map(delta => -delta))
    expect(reader.scene()).toBe(2)
  })

  it('scrolls freely inside a long scene', () => {
    const reader = createReader([3, 1])
    reader.scroll([0.5, 0.5, 0.5])
    expect(reader.position()).toBeCloseTo(1.5)
  })

  it('lets the reader change their mind while the page turns', () => {
    const reader = createReader([1, 1], 0.9)
    reader.scroll([0.2, -0.1])
    expect(reader.scene()).toBe(0)
  })

  it('lets a wheel that never stops go on after a pause on the scene', () => {
    const reader = createReader([1, 1, 1], 0.95)
    reader.scroll(Array.from({ length: 60 }, () => 0.1))
    expect(reader.scene()).toBe(1)
    reader.scroll(Array.from({ length: 80 }, () => 0.1))
    expect(reader.scene()).toBe(2)
  })

  it('stops at both ends', () => {
    const reader = createReader([1, 1], 1.5)
    reader.scroll(flick)
    expect(reader.position()).toBe(2)
    reader.wait(1)
    reader.scroll([-5])
    reader.wait(2)
    reader.scroll([-5])
    expect(reader.position()).toBe(0)
  })
})
