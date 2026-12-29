/** Order in which a knight visits the 64 squares (Warnsdorff): the page flips in its steps. */

const JUMPS = [
  [1, 2],
  [2, 1],
  [-1, 2],
  [-2, 1],
  [1, -2],
  [2, -1],
  [-1, -2],
  [-2, -1],
] as const

export const knightTour = (startX = 6, startY = 7): readonly number[] => {
  const order = Array.from({ length: 64 }, () => -1)
  const isFree = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < 8 && y < 8 && order[y * 8 + x] === -1
  const exits = (x: number, y: number) =>
    JUMPS.map(([dx, dy]) => [x + dx, y + dy] as const).filter(([nx, ny]) => isFree(nx, ny))
  type Cell = readonly [number, number]
  let current: Cell | undefined = [startX, startY]
  let step = 0
  while (current) {
    const [x, y]: Cell = current
    order[y * 8 + x] = step
    step += 1
    current = exits(x, y).sort((a, b) => exits(...a).length - exits(...b).length)[0]
  }
  // The heuristic may strand a few squares: they flip last.
  return order.map(value => (value === -1 ? Math.min(63, step++) : value))
}
