import type { RiftStoryDto, RiftStoryRecord } from '@finance-os/rift/story-contract'
import {
  formatAverage,
  formatCount,
  formatDay,
  formatNumber,
  formatScore,
  formatShare,
} from '../format'
import type { Champion } from '../kit'
import type { Figure } from './board'
import { type GameMark, toGameMarks } from './games'

export interface CastBar {
  readonly spell: string
  readonly icon: string
  readonly value: string
  /** 0 to 1, against the most used spell. */
  readonly share: number
}

export interface Insight {
  readonly kicker: string
  readonly title: string
  readonly text: string
}

export interface ChampionRecordPage {
  readonly tiles: readonly Figure[]
  /** Null when no game carries the casts. */
  readonly casts: readonly CastBar[] | null
  readonly recent: readonly GameMark[]
}

export interface ChampionPage {
  /** Null without any game on this champion: the scene shows its official kit. */
  readonly record: ChampionRecordPage | null
  readonly insight: Insight
}

/** Fewer games draw no trend. */
const MIN_RECENT = 5

const castBars = (record: RiftStoryRecord, champion: Champion): readonly CastBar[] | null => {
  const casts = record.abilityCasts
  const most = Math.max(...(casts ?? [0]))
  if (!casts || most === 0) return null
  return champion.spells.map(({ name, icon }, slot) => {
    const value = casts[slot] ?? 0
    return { spell: name, icon, value: formatAverage(value), share: value / most }
  })
}

/** The opponent who wins most often, else the best game: never both, one thing to remember. */
const recordInsight = ({ duels, best }: RiftStoryRecord): Insight => {
  const hardest = duels.at(-1)
  const easiest = duels[0]
  if (hardest && hardest.wins / hardest.games < 0.5) {
    const lost = `${formatCount(hardest.wins, 'victoire')} en ${hardest.games} parties contre ${hardest.name}.`
    const won =
      easiest && easiest !== hardest && easiest.wins / easiest.games > 0.5
        ? ` Face à ${easiest.name}, tu en gagnes ${easiest.wins} sur ${easiest.games}.`
        : ''
    return { kicker: 'Tes duels', title: `${hardest.name} te résiste`, text: `${lost}${won}` }
  }
  const opponent = best.opponent ? `, contre ${best.opponent}` : ''
  return {
    kicker: 'Ta meilleure partie',
    title: `${formatScore(best)}, ta plus belle`,
    text: `Le ${formatDay(best.startedAt)}${opponent}. ${best.win ? 'Partie gagnée.' : 'Partie perdue malgré tout.'}`,
  }
}

export const championPage = (story: RiftStoryDto, champion: Champion): ChampionPage => {
  const record = story.signature[champion.index]?.record
  if (!record) {
    return { record: null, insight: { kicker: 'Conseil officiel', ...champion.advice } }
  }
  return {
    record: {
      tiles: [
        { value: formatNumber(record.games, 0), label: record.games > 1 ? 'parties' : 'partie' },
        { value: formatShare(record.wins, record.games), label: 'victoires' },
        { value: formatNumber(record.kda), label: 'KDA' },
        { value: formatNumber(record.damagePerMin, 0), label: 'dégâts par minute' },
      ],
      casts: castBars(record, champion),
      recent: record.recent.length >= MIN_RECENT ? toGameMarks(record.recent) : [],
    },
    insight: recordInsight(record),
  }
}
