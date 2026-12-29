/** Lehmer generator: the same stone, cracks and veins on every visit and on the server. */
export const seededRandom = (seed: number) => {
  let state = seed
  return () => {
    state = (state * 16_807) % 2_147_483_647
    return state / 2_147_483_647
  }
}
