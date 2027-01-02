/** Scalar helpers shared by the immersive stories (`/chess`, `/rift`). */

export const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value))

export const mix = (from: number, to: number, amount: number) => from + (to - from) * amount

/** Hermite step between two edges, 0 before `from` and 1 after `to`. */
export const smoothstep = (from: number, to: number, value: number) => {
  const t = clamp((value - from) / (to - from))
  return t * t * (3 - 2 * t)
}

/** Quintic ease in and out over 0..1, with a flat start and end. */
export const smootherstep = (t: number) => t * t * t * (t * (6 * t - 15) + 10)

/** Damped overshoot from 0 to 1, for elements that land. */
export const springOut = (t: number) => {
  if (t <= 0) return 0
  if (t >= 1) return 1
  return 1 - Math.exp(-6.5 * t) * Math.cos(t * 11)
}

/** Frame-rate independent share of the way to go for an exponential follow of `rate` per second. */
export const follow = (rate: number, dt: number) => 1 - Math.exp(-dt * rate)

/** `#rrggbb` to linear 0..1 channels, as shaders read them. */
export const hexToRgb = (hex: string): [number, number, number] => [
  Number.parseInt(hex.slice(1, 3), 16) / 255,
  Number.parseInt(hex.slice(3, 5), 16) / 255,
  Number.parseInt(hex.slice(5, 7), 16) / 255,
]
