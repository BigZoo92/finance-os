/** Riot map units to the square map picture, bottom left at the origin. */
export const MAP_UNITS = 14_870

export const MAP_CENTER = { x: MAP_UNITS / 2, y: MAP_UNITS / 2 } as const
const FOUNTAIN = { x: 540, y: 540 } as const

interface MapPoint {
  readonly x: number
  readonly y: number
}

export const toPicture = (point: MapPoint, size: number): MapPoint => ({
  x: (point.x / MAP_UNITS) * size,
  y: size - (point.y / MAP_UNITS) * size,
})

/** `shareX` and `shareY` are 0 to 1 from the top left corner of the picture. */
export const fromPicture = (shareX: number, shareY: number): MapPoint => ({
  x: shareX * MAP_UNITS,
  y: (1 - shareY) * MAP_UNITS,
})

/** Straight line from the own fountain, without boots. */
export const walkSeconds = (point: MapPoint, moveSpeed: number) =>
  Math.hypot(point.x - FOUNTAIN.x, point.y - FOUNTAIN.y) / moveSpeed
