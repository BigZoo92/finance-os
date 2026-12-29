/** Resolution of the canvas when frames stay slow. */

const STEP = 0.5
const SHARP = 1
/** Without a graphics card, a softer picture that moves beats a sharp one that hangs. */
const SOFT = 0.5
/** Average frame, in milliseconds, that allows the soft picture. */
const HEAVY_FRAME = 60

/** Null when nothing is left to lower. */
export const lowerPixelRatio = (current: number, averageFrame: number): number | null => {
  const floor = averageFrame > HEAVY_FRAME ? SOFT : SHARP
  return current > floor ? Math.max(floor, current - STEP) : null
}
