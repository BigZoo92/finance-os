/**
 * L-22 Duo Constellation: pure layout of two linked player structures from the
 * consented duo payload (`/rift/duo`). The API only returns partners with a
 * recorded consent; this model never adds anyone.
 *
 * Mapping: the owner star on the left, the partner star on the right; around
 * each star one satellite per champion played together (size = games); a link
 * per champion pair (width = games, brightness = win rate); the bridge between
 * the stars is the duo itself (width = games together).
 */

export type DuoPairInput = {
  ownChampionId: number
  partnerChampionId: number
  name: string
  games: number
  wins: number
}

export type DuoSatellite = {
  side: 'own' | 'partner'
  championId: number
  games: number
  position: [number, number, number]
  size: number
}
export type DuoLink = {
  id: string
  name: string
  games: number
  wins: number
  winRate: number
  from: [number, number, number]
  to: [number, number, number]
  width: number
}

export const DUO_STAR_X = 2.6
const ORBIT = 1.35

const satellites = (
  side: 'own' | 'partner',
  totals: ReadonlyMap<number, number>
): DuoSatellite[] => {
  const entries = [...totals.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])
  const max = Math.max(1, ...entries.map(([, games]) => games))
  const centre = side === 'own' ? -DUO_STAR_X : DUO_STAR_X
  // Fan the satellites on the far side of each star so links cross the middle.
  return entries.map(([championId, games], index) => {
    const t = entries.length === 1 ? 0.5 : index / (entries.length - 1)
    const angle = (side === 'own' ? Math.PI : 0) + (t - 0.5) * Math.PI * 1.1
    return {
      side,
      championId,
      games,
      size: 0.08 + 0.14 * Math.sqrt(games / max),
      position: [
        centre + Math.cos(angle) * ORBIT,
        Math.sin(angle) * ORBIT,
        ((index % 3) - 1) * 0.35,
      ],
    }
  })
}

export const duoConstellation = (pairs: readonly DuoPairInput[]) => {
  const own = new Map<number, number>()
  const partner = new Map<number, number>()
  for (const pair of pairs) {
    own.set(pair.ownChampionId, (own.get(pair.ownChampionId) ?? 0) + pair.games)
    partner.set(pair.partnerChampionId, (partner.get(pair.partnerChampionId) ?? 0) + pair.games)
  }
  const ownSats = satellites('own', own)
  const partnerSats = satellites('partner', partner)
  const at = (list: readonly DuoSatellite[], id: number) =>
    list.find(s => s.championId === id)?.position ?? [0, 0, 0]
  const maxGames = Math.max(1, ...pairs.map(p => p.games))
  const links: DuoLink[] = pairs.map(pair => ({
    id: `${pair.ownChampionId}-${pair.partnerChampionId}`,
    name: pair.name,
    games: pair.games,
    wins: pair.wins,
    winRate: pair.games === 0 ? 0 : pair.wins / pair.games,
    from: at(ownSats, pair.ownChampionId),
    to: at(partnerSats, pair.partnerChampionId),
    width: 0.008 + 0.03 * (pair.games / maxGames),
  }))
  return { satellites: [...ownSats, ...partnerSats], links }
}
