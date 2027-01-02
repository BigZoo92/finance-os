import { describe, expect, it } from 'vitest'
import { DUO_STAR_X, duoConstellation } from './duo-model'

const pairs = [
  { ownChampionId: 103, partnerChampionId: 117, name: 'Ahri et Lulu', games: 5, wins: 2 },
  { ownChampionId: 103, partnerChampionId: 111, name: 'Ahri et Nautilus', games: 3, wins: 0 },
  { ownChampionId: 112, partnerChampionId: 43, name: 'Viktor et Karma', games: 3, wins: 1 },
]

describe('Duo Constellation (L-22)', () => {
  const model = duoConstellation(pairs)

  it('builds one satellite per champion and side, sized by games together', () => {
    const own = model.satellites.filter(s => s.side === 'own')
    const partner = model.satellites.filter(s => s.side === 'partner')
    expect(own.map(s => s.championId)).toEqual([103, 112])
    expect(own[0]?.games).toBe(8)
    expect(own[0]?.size).toBeGreaterThan(own[1]?.size ?? 1)
    expect(partner).toHaveLength(3)
  })

  it('keeps each structure on its own side of the bridge', () => {
    const own = model.satellites.filter(s => s.side === 'own').map(s => s.position[0])
    const partner = model.satellites.filter(s => s.side === 'partner').map(s => s.position[0])
    expect(Math.max(...own)).toBeLessThan(0)
    expect(Math.min(...partner)).toBeGreaterThan(0)
    expect(DUO_STAR_X).toBeGreaterThan(0)
  })

  it('links exactly the consented pairs it received, nothing more', () => {
    expect(model.links.map(l => l.id)).toEqual(['103-117', '103-111', '112-43'])
    expect(model.links[0]?.winRate).toBeCloseTo(0.4, 10)
    expect(model.links[0]?.width).toBeGreaterThan(model.links[1]?.width ?? 1)
  })

  it('is empty without consented data', () => {
    expect(duoConstellation([])).toEqual({ satellites: [], links: [] })
  })
})
