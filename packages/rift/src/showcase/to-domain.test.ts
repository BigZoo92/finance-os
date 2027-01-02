import { describe, expect, it } from 'bun:test'
import { createRng } from '../core/rng'
import { normalizeMatch, normalizeTimeline } from '../riot/normalize'
import { buildShowcasePayloads } from './dataset'
import { toRiotMatchPayload, toRiotTimelinePayload } from './riot-payloads'
import { type SimSlot, simulateMatch } from './simulate'
import { simToDomainMatch, simToDomainTimeline } from './to-domain'

const slots: SimSlot[] = (['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'] as const)
  .flatMap((role, roleIndex) =>
    ([100, 200] as const).map((teamId, teamIndex) => ({
      participantId: teamIndex * 5 + roleIndex + 1,
      teamId,
      role,
      puuid: `p-${teamId}-${role}`,
      gameName: null,
      tagLine: null,
      championId: [
        [266, 122],
        [64, 234],
        [103, 238],
        [222, 51],
        [412, 89],
      ][roleIndex]![teamIndex]!,
      skill: 0,
      farmSkill: 0,
      visionSkill: 0,
      earlyBonus: 0,
      lateBonus: 0,
      keystone: 8010,
      primaryStyle: 8000,
      subStyle: 8400,
      coreItems: [3071, 6333, 3053] as const,
    }))
  )
  .sort((left, right) => left.participantId - right.participantId)

const sim = simulateMatch({
  matchId: 'EUW1_7999999999',
  startMs: Date.UTC(2026, 9, 1, 18),
  patch: '16.21',
  slots,
  bans: { 100: [157, 517, 84, 1, 25], 200: [99, 43, 131, 145, 67] },
  rng: createRng(99),
})

describe('synthetic serialization', () => {
  it('direct domain mapping equals the normalizer output of the Riot-shaped payloads', () => {
    const match = normalizeMatch(toRiotMatchPayload(sim))
    const timeline = normalizeTimeline(toRiotTimelinePayload(sim))
    if (!match.ok || !timeline.ok) throw new Error('synthetic payload rejected')
    expect(simToDomainMatch(sim)).toEqual(match.value)
    expect(simToDomainTimeline(sim)).toEqual(timeline.value)
  })

  it('is deterministic for a seed', () => {
    const first = buildShowcasePayloads(5)
    const second = buildShowcasePayloads(5)
    expect(JSON.stringify(first.matches.slice(0, 3))).toBe(
      JSON.stringify(second.matches.slice(0, 3))
    )
  })
})
