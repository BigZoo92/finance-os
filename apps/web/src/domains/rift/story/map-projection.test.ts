import { expect, it } from 'vitest'
import { fromPicture, MAP_CENTER, MAP_UNITS, toPicture, walkSeconds } from './map-projection'

it('puts the own base bottom left and the enemy base top right', () => {
  expect(toPicture({ x: 0, y: 0 }, 400)).toEqual({ x: 0, y: 400 })
  expect(toPicture({ x: MAP_UNITS, y: MAP_UNITS }, 400)).toEqual({ x: 400, y: 0 })
  expect(toPicture(MAP_CENTER, 400)).toEqual({ x: 200, y: 200 })
})

it('reads a place back from the picture', () => {
  const place = { x: 3000, y: 11_000 }
  const { x, y } = toPicture(place, 1)
  const read = fromPicture(x, y)
  expect(read.x).toBeCloseTo(place.x)
  expect(read.y).toBeCloseTo(place.y)
})

it('counts the walk from the own fountain', () => {
  expect(walkSeconds({ x: 540, y: 540 }, 350)).toBe(0)
  expect(walkSeconds({ x: 540 + 3500, y: 540 }, 350)).toBe(10)
})
