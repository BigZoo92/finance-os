/**
 * One `requestAnimationFrame` loop that stops with the tab and reports lasting slowness.
 */

const MAX_STEP = 0.05
const MIN_STEP = 0.001
/** Average frame above which quality should drop, in milliseconds. */
const SLOW_FRAME = 24
/** Leave the first seconds alone: shaders compile and textures upload. */
const WARM_UP = 4_000
/** A longer gap is a pause, not a slow frame. */
const PAUSE = 1_000
/** Weight limit of one frame, so a single hitch never lowers the quality. */
const LONGEST_FRAME = 180

export interface FrameLoopOptions {
  readonly onFrame: (now: number, dt: number) => void
  /** Gets the average frame, returns true when it made the frames lighter. */
  readonly onSlow: (averageFrame: number) => boolean
}

export const createFrameLoop = ({ onFrame, onSlow }: FrameLoopOptions) => {
  let handle = 0
  let startedAt = 0
  let previous = 0
  let average = 16

  const tick = (time: number) => {
    const elapsed = time - previous
    previous = time
    onFrame((time - startedAt) / 1000, Math.min(MAX_STEP, Math.max(MIN_STEP, elapsed / 1000)))
    if (elapsed < PAUSE) average = average * 0.96 + Math.min(elapsed, LONGEST_FRAME) * 0.04
    if (average > SLOW_FRAME && time - startedAt > WARM_UP && onSlow(average)) average = 16
    handle = requestAnimationFrame(tick)
  }

  const resume = () => {
    if (handle !== 0) return
    previous = performance.now()
    handle = requestAnimationFrame(tick)
  }
  const pause = () => {
    cancelAnimationFrame(handle)
    handle = 0
  }
  const onVisibility = () => (document.hidden ? pause() : resume())

  return {
    start() {
      startedAt = performance.now()
      document.addEventListener('visibilitychange', onVisibility)
      onVisibility()
    },
    stop() {
      document.removeEventListener('visibilitychange', onVisibility)
      pause()
    },
  }
}
