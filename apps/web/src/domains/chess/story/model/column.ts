import { clamp, mix } from '@/domains/shared/story/easing'

/** Rating column: one groove per game, the radius gives the Elo. */

export const COLUMN_HEIGHT = 17
const MIN_RADIUS = 0.34
const MAX_RADIUS = 1.72
const SMOOTHING = 3
const GROOVE_DEPTH = 0.017

/** Mean over the neighbours, so a single game never cuts a disc in the stone. */
export const smoothRatings = (ratings: readonly number[]) =>
  ratings.map((_, index) => {
    const around = ratings.slice(Math.max(0, index - SMOOTHING), index + SMOOTHING + 1)
    return around.reduce((sum, value) => sum + value, 0) / around.length
  })

/** Radius of the stone for each game. */
export const columnRadii = (ratings: readonly number[]) => {
  const low = Math.min(...ratings)
  const range = Math.max(...ratings) - low
  return smoothRatings(ratings).map(rating =>
    range === 0
      ? (MIN_RADIUS + MAX_RADIUS) / 2
      : mix(MIN_RADIUS, MAX_RADIUS, (rating - low) / range)
  )
}

/** Outline to turn on the lathe, from the base to the top, as [radius, height] pairs. */
export const columnOutline = (radii: readonly number[]): readonly (readonly [number, number])[] => {
  const step = COLUMN_HEIGHT / Math.max(1, radii.length)
  return [
    [0, 0],
    ...radii.flatMap((radius, index) => {
      const height = columnY(index, radii.length)
      return [
        [radius, height],
        [radius - GROOVE_DEPTH, height + step * 0.55],
      ] as const
    }),
    [0, COLUMN_HEIGHT],
  ]
}

export const columnY = (index: number, count: number) =>
  (index / Math.max(1, count - 1)) * COLUMN_HEIGHT

export const columnIndex = (height: number, count: number) =>
  clamp(Math.round((height / COLUMN_HEIGHT) * (count - 1)), 0, count - 1)
