import { clamp, follow, mix, smootherstep } from './easing'

/**
 * Story director: turns a scroll position into scenes, passages and a gesture.
 *
 * The scroll only picks the scene and leans on it. Each scene runs on its own clock, a page
 * turn plays in time (its speed comes from the gesture) and can be reversed midway, and the
 * strength of the gesture feeds a spring (`lean`) everything on stage hangs from. This module
 * is pure: no DOM, no timer. The caller steps it once per frame.
 */

/** Fastest scroll taken into account, in screens per second. */
const MAX_VELOCITY = 24
const VELOCITY_RATE = 14
const LEAN_STIFFNESS = 130
const LEAN_DAMPING = 10.5
/** How far past a boundary the scroll must go before the page turns, in screens. */
const BOUNDARY_SLACK = 0.03
/** A passage can turn back until this point and pick another target until `RETARGET_UNTIL`. */
const REVERSE_UNTIL = 0.72
const RETARGET_UNTIL = 0.1
const DEFAULT_REVEAL_AT = 0.58

export interface Passage {
  readonly from: number
  readonly to: number
  /** Scene photographed when the passage started; it stays the same when the passage reverses. */
  readonly snapshot: number
  /** Boundary crossed, 0 between the first two scenes: picks the way the page turns. */
  readonly kind: number
  /** 0 to 1 in time. */
  readonly t: number
  /** Strength of the gesture that started the passage, 0 to 1. */
  readonly power: number
  readonly revealed: boolean
}

export interface DirectorHooks {
  /** A scene becomes a target: its clock restarts. Called again if it is retargeted later. */
  readonly onEnter?: (scene: number) => void
  /** Called before anything moves, while the leaving scene is still fully drawn. */
  readonly onDepart?: (passage: Passage) => void
  readonly onReveal?: (scene: number) => void
  readonly onHide?: (scene: number) => void
  /** The scene announced to the reader changed (chapter label, `aria-current`). */
  readonly onHeading?: (scene: number) => void
  readonly onSettle?: (scene: number) => void
}

export interface DirectorOptions {
  /** Length of each scene in screens. */
  readonly lengths: readonly number[]
  readonly reducedMotion?: boolean
  /** Seconds of a passage for a gentle and for a violent gesture. */
  readonly passageSeconds?: { readonly slow: number; readonly fast: number }
  /** Extra duration factor per passage kind. */
  readonly passageStretch?: Readonly<Record<number, number>>
  /** Point of the passage where the arriving content appears. */
  readonly revealAt?: number
  readonly hooks?: DirectorHooks
}

export interface SceneLocation {
  readonly scene: number
  /** Position inside the scene, 0 to 1. */
  readonly progress: number
}

export const createTimeline = (lengths: readonly number[]) => {
  const offsets: number[] = []
  let total = 0
  for (const length of lengths) {
    offsets.push(total)
    total += length
  }
  const locate = (position: number): SceneLocation => {
    const bounded = clamp(position, 0, total - 1e-4)
    let scene = 0
    while (scene < lengths.length - 1 && bounded >= (offsets[scene + 1] ?? total)) scene += 1
    const progress = (bounded - (offsets[scene] ?? 0)) / (lengths[scene] ?? 1)
    return { scene, progress }
  }
  /** Scroll position, in screens, of a point inside a scene. */
  const positionOf = (scene: number, progress = 0) =>
    (offsets[scene] ?? 0) + (lengths[scene] ?? 0) * progress
  return { offsets, total, locate, positionOf }
}
export type StoryTimeline = ReturnType<typeof createTimeline>

export const createDirector = ({
  lengths,
  reducedMotion = false,
  passageSeconds = { slow: 1.5, fast: 0.85 },
  passageStretch = {},
  revealAt = DEFAULT_REVEAL_AT,
  hooks = {},
}: DirectorOptions) => {
  const timeline = createTimeline(lengths)
  const last = lengths.length - 1
  const clocks = lengths.map(() => 0)
  const progress = lengths.map(() => 0)
  let scene = 0
  let heading = 0
  let passage: (Passage & { readonly seconds: number }) | null = null
  let position = 0
  let velocity = 0
  let lean = 0
  let leanVelocity = 0

  const kindBetween = (from: number, to: number) => Math.min(last - 1, to > from ? to - 1 : to)

  const announce = (next: number) => {
    if (next === heading) return
    heading = next
    hooks.onHeading?.(next)
  }

  const enter = (next: number) => {
    clocks[next] = 0
    hooks.onEnter?.(next)
  }

  const depart = (to: number) => {
    const from = scene
    enter(to)
    if (reducedMotion) {
      hooks.onHide?.(from)
      scene = to
      hooks.onReveal?.(to)
      announce(to)
      hooks.onSettle?.(to)
      return
    }
    const kind = kindBetween(from, to)
    const power = clamp(Math.abs(velocity) / 7)
    passage = {
      from,
      to,
      snapshot: from,
      kind,
      t: 0,
      power,
      revealed: false,
      seconds: mix(passageSeconds.slow, passageSeconds.fast, power) * (passageStretch[kind] ?? 1),
    }
    hooks.onDepart?.(passage)
    hooks.onHide?.(from)
    announce(to)
  }

  const advancePassage = (target: number, dt: number) => {
    if (!passage) return
    if (target === passage.from && passage.t < REVERSE_UNTIL) {
      const { from, to } = passage
      passage = { ...passage, from: to, to: from, t: 1 - passage.t, revealed: false }
      hooks.onHide?.(to)
      announce(from)
    } else if (target !== passage.to && target !== passage.from && passage.t < RETARGET_UNTIL) {
      const abandoned = passage.to
      passage = { ...passage, to: target, kind: kindBetween(passage.from, target) }
      hooks.onHide?.(abandoned)
      enter(target)
      announce(target)
    }
    const t = Math.min(1, passage.t + (dt / passage.seconds) * (1 + Math.abs(velocity) * 0.09))
    passage = { ...passage, t }
    if (!passage.revealed && t > revealAt) {
      passage = { ...passage, revealed: true }
      hooks.onReveal?.(passage.to)
    }
    if (t >= 1) {
      scene = passage.to
      passage = null
      hooks.onSettle?.(scene)
    }
  }

  const isPlaying = (index: number) =>
    index === scene || (passage !== null && (index === passage.to || index === passage.from))

  return {
    timeline,

    /** Starts on the scene under `at` without a passage (first frame, restored scroll). */
    settle(at: number) {
      const location = timeline.locate(at)
      position = at
      velocity = 0
      passage = null
      scene = location.scene
      heading = scene
      for (let index = 0; index < lengths.length; index += 1) {
        progress[index] = index === scene ? location.progress : index < scene ? 1 : 0
      }
      enter(scene)
      hooks.onHeading?.(scene)
      hooks.onReveal?.(scene)
      hooks.onSettle?.(scene)
    },

    step(at: number, dt: number) {
      const raw = clamp((at - position) / dt, -MAX_VELOCITY, MAX_VELOCITY)
      position = at
      velocity += (raw - velocity) * follow(VELOCITY_RATE, dt)
      if (!reducedMotion) {
        const push = Math.tanh(velocity * 0.16)
        leanVelocity += ((push - lean) * LEAN_STIFFNESS - leanVelocity * LEAN_DAMPING) * dt
        lean += leanVelocity * dt
      }

      const location = timeline.locate(at)
      for (let index = 0; index < lengths.length; index += 1) {
        if (isPlaying(index)) clocks[index] = (clocks[index] ?? 0) + dt
        const goal = index === location.scene ? location.progress : index < location.scene ? 1 : 0
        const gap = goal - (progress[index] ?? 0)
        const seconds = 0.1 + Math.min(0.34, Math.abs(gap) * 0.6)
        progress[index] =
          (progress[index] ?? 0) + (reducedMotion ? gap : gap * follow(1 / seconds, dt))
      }

      if (passage) {
        advancePassage(location.scene, dt)
      } else if (location.scene !== scene) {
        const boundary = timeline.offsets[Math.max(location.scene, scene)] ?? 0
        const slack = Math.abs(location.scene - scene) > 1 ? 0 : BOUNDARY_SLACK
        if (Math.abs(at - boundary) > slack) depart(location.scene)
      }
    },

    /** Adds energy to the spring, for a click or a power released on stage. */
    kick(energy: number) {
      if (!reducedMotion) leanVelocity += energy
    },

    get scene() {
      return scene
    },
    /** Scene announced to the reader: the target as soon as a passage starts. */
    get heading() {
      return heading
    },
    get passage(): Passage | null {
      return passage
    },
    get velocity() {
      return velocity
    },
    /** Spring left by the last gestures, about -1 to 1. */
    get lean() {
      return lean
    },
    get overall() {
      return clamp(position / timeline.total)
    },
    /** Seconds since the scene was entered. */
    clock: (index: number) => clocks[index] ?? 0,
    progress: (index: number) => progress[index] ?? 0,
    isPlaying,
  }
}
export type StoryDirector = ReturnType<typeof createDirector>

/** Scenes in reading order with the page-turn amount, as the passage shaders expect them. */
export const passageBlend = (passage: Passage) => {
  const low = Math.min(passage.from, passage.to)
  const high = Math.max(passage.from, passage.to)
  const eased = smootherstep(passage.t)
  return {
    low,
    high,
    /** 0 shows `low`, 1 shows `high`. */
    amount: passage.to > passage.from ? eased : 1 - eased,
    kind: passage.kind,
    /** Side carrying the photographed text: 1 for `low`, 2 for `high`. */
    snapshotSide: passage.snapshot === low ? (1 as const) : (2 as const),
  }
}
