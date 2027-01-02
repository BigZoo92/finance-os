import type { StoryTimeline } from './director'
import { clamp } from './easing'

/**
 * One gesture turns one page at most. Inside a scene the scroll is free. Once a boundary is
 * crossed, what is left of the gesture is absorbed, so the inertia of a trackpad or of a flick
 * never carries the reader over a scene. Pure: positions in screens, times in seconds.
 */

/** Where the scroll lands past a boundary, in screens: enough for the director to turn. */
const LANDING = 0.05
/** A silence this long ends a gesture. */
const GESTURE_GAP = 0.15
/** Shortest stop on a scene, when no passage plays (reduced motion). */
const MIN_HOLD = 0.5
/** A wheel that never stops may go on this long after the page has turned. */
const LINGER = 0.7

export interface GateInput {
  readonly position: number
  /** Wanted move, in screens. */
  readonly delta: number
  readonly now: number
  /** A page is turning. */
  readonly turning: boolean
}

export const createScrollGate = (timeline: StoryTimeline) => {
  let direction = 0
  let holdUntil = 0
  let lastInput = Number.NEGATIVE_INFINITY

  return {
    /** Forgets the current gesture: a finger has just been put down. */
    begin() {
      lastInput = Number.NEGATIVE_INFINITY
    },
    /** Position the scroll should take. */
    push({ position, delta, now, turning }: GateInput): number {
      const isNewGesture = now - lastInput > GESTURE_GAP
      lastInput = now
      if (delta === 0) return position
      if (direction !== 0) {
        if (turning) holdUntil = Math.max(holdUntil, now + LINGER)
        const isBack = Math.sign(delta) !== direction
        const isHeld = turning || (now < holdUntil && !isNewGesture)
        if (isHeld && !isBack) return position
        direction = 0
      }

      const { scene } = timeline.locate(position)
      const start = timeline.offsets[scene] ?? 0
      const end = timeline.offsets[scene + 1] ?? timeline.total
      const next = clamp(position + delta, 0, timeline.total)
      const isLeaving = delta > 0 ? next >= end && end < timeline.total : next < start
      if (!isLeaving) return next
      direction = Math.sign(delta)
      holdUntil = now + MIN_HOLD
      return delta > 0 ? end + LANDING : start - LANDING
    },
  }
}
export type ScrollGate = ReturnType<typeof createScrollGate>
