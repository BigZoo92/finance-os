import { describe, expect, it } from 'bun:test'
import { toParticipantGames } from '../analytics/participant-games'
import {
  FIXTURE_FOCUS_PUUID,
  fixtureAccount,
  fixtureLeagueEntries,
  fixtureMasteries,
  fixtureMatch,
  fixtureTimeline,
} from './fixtures/riot-fixtures'
import {
  normalizeAccount,
  normalizeLeagueEntries,
  normalizeMasteries,
  normalizeMatch,
  normalizeTimeline,
  patchFromGameVersion,
} from './normalize'
import { classifyResource } from './resource-keys'

describe('normalizeMatch on a Riot-shaped MatchDto', () => {
  const result = normalizeMatch(fixtureMatch)
  if (!result.ok) throw new Error(result.issues.join(', '))
  const match = result.value
  const focus = match.participants.find(participant => participant.puuid === FIXTURE_FOCUS_PUUID)!

  it('maps identity, patch and timing', () => {
    expect(match.matchId).toBe('EUW1_7000000001')
    expect(match.patch).toBe('16.21')
    expect(match.durationS).toBe(1845)
    expect(match.startedAt).toBe(new Date(1_791_000_090_000).toISOString())
    expect(match.startedAt.endsWith('Z')).toBe(true)
  })

  it('maps participant stats from Riot field names', () => {
    expect(focus.riotId).toBe('Fixture#TEST')
    expect(focus.role).toBe('MIDDLE')
    expect(focus.kills).toBe(7)
    expect(focus.cs).toBe(221 + 8)
    expect(focus.items).toEqual([6653, 3020, 3089, 3157])
    expect(focus.keystone).toBe(8112)
    expect(focus.primaryStyle).toBe(8100)
    expect(focus.subStyle).toBe(8200)
    expect(focus.firstBloodKill).toBe(true)
  })

  it('keeps ability casts only when Riot reports all four', () => {
    const castsOf = (casts: Record<string, number>) => {
      const normalized = normalizeMatch({
        ...fixtureMatch,
        info: {
          ...fixtureMatch.info,
          participants: fixtureMatch.info.participants.map(participant => ({
            ...participant,
            spell1Casts: undefined,
            spell2Casts: undefined,
            spell3Casts: undefined,
            spell4Casts: undefined,
            ...casts,
          })),
        },
      })
      if (!normalized.ok) throw new Error(normalized.issues.join(', '))
      return normalized.value.participants[0]!
    }
    const all = { spell1Casts: 80, spell2Casts: 40, spell3Casts: 55, spell4Casts: 9 }
    expect(castsOf(all).abilityCasts).toEqual([80, 40, 55, 9])
    expect('abilityCasts' in castsOf({})).toBe(false)
    expect('abilityCasts' in castsOf({ spell1Casts: 80 })).toBe(false)
  })

  it('drops empty bans and keeps objectives', () => {
    expect(match.teams[0]).toMatchObject({
      teamId: 100,
      win: true,
      bans: [157],
      dragons: 3,
      barons: 1,
      towers: 8,
    })
  })

  it('strips fields RIFT//OS does not use', () => {
    const serialized = JSON.stringify(match)
    expect(serialized).not.toContain('summonerId')
    expect(serialized).not.toContain('missions')
    expect(serialized).not.toContain('challenges')
  })

  it('rejects malformed payloads without throwing', () => {
    const broken = normalizeMatch({
      metadata: fixtureMatch.metadata,
      info: { ...fixtureMatch.info, participants: [] },
    })
    expect(broken.ok).toBe(false)
    if (!broken.ok) expect(broken.issues.length).toBeGreaterThan(0)
    expect(normalizeMatch(null).ok).toBe(false)
  })
})

describe('normalizeTimeline on a Riot-shaped MatchTimelineDto', () => {
  const result = normalizeTimeline(fixtureTimeline)
  if (!result.ok) throw new Error(result.issues.join(', '))
  const timeline = result.value

  it('keeps one frame per minute with positions', () => {
    expect(timeline.frames.map(frame => frame.minute)).toEqual([0, 1, 2, 3])
    expect(timeline.frames[2]?.participants[2]).toMatchObject({
      participantId: 3,
      x: 3200,
      y: 2400,
      totalGold: 1540,
    })
  })

  it('keeps only supported events with stable evidence ids', () => {
    expect(timeline.events.map(event => event.type)).toEqual([
      'ITEM_PURCHASED',
      'WARD_PLACED',
      'CHAMPION_KILL',
      'ELITE_MONSTER_KILL',
      'BUILDING_KILL',
    ])
    expect(timeline.events[2]).toMatchObject({
      id: 'EUW1_7000000001:e2',
      killerId: 3,
      victimId: 8,
      assistIds: [2],
    })
  })

  it('credits building kills to the destroying team', () => {
    expect(timeline.events.find(event => event.type === 'BUILDING_KILL')?.teamId).toBe(100)
    expect(timeline.events.find(event => event.type === 'ELITE_MONSTER_KILL')?.teamId).toBe(100)
  })
})

describe('participant games from fixtures', () => {
  it('derives lane differences against the opponent in the same role', () => {
    const match = normalizeMatch(fixtureMatch)
    const timeline = normalizeTimeline(fixtureTimeline)
    if (!match.ok || !timeline.ok) throw new Error('fixtures invalid')
    const [game] = toParticipantGames(match.value, timeline.value, { puuid: FIXTURE_FOCUS_PUUID })
    expect(game?.opponentChampionId).toBe(238)
    expect(game?.goldDiff).toEqual([0, 120, 240, 360])
    expect(game?.killsSeries).toEqual([0, 0, 1, 1])
    // Ahri at the dragon? Positions at minute 2 are far from the pit: not present.
    expect(game?.objectiveParticipation).toBe(0)
    expect(game?.killParticipation).toBeCloseTo((7 + 9) / (3 * 4 + 7), 6)
  })
})

describe('profile normalizers', () => {
  it('accepts Account-V1, League-V4 and Champion-Mastery-V4 shapes', () => {
    expect(normalizeAccount(fixtureAccount)).toEqual({ ok: true, value: fixtureAccount })
    const league = normalizeLeagueEntries(fixtureLeagueEntries)
    expect(league.ok && league.value[0]).toMatchObject({
      tier: 'EMERALD',
      division: 'II',
      leaguePoints: 47,
    })
    const mastery = normalizeMasteries(fixtureMasteries)
    expect(mastery.ok && mastery.value[0]).toMatchObject({ championId: 103, championLevel: 12 })
  })

  it('refuses an unknown tier', () => {
    expect(normalizeLeagueEntries([{ ...fixtureLeagueEntries[0], tier: 'WOOD' }]).ok).toBe(false)
  })
})

describe('resource routing', () => {
  it('classifies by resource key, then by shape', () => {
    expect(classifyResource('riot', 'riot:match:EUW1_1', {})).toBe('match')
    expect(classifyResource('riot', 'riot:timeline:EUW1_1', {})).toBe('timeline')
    expect(classifyResource('riot', 'other', fixtureTimeline)).toBe('timeline')
    expect(classifyResource('ddragon', 'ddragon:champion:16.23.1', {})).toBe('ddragon-champion')
    expect(classifyResource('chesscom', 'chesscom:archive:x', {})).toBe('unsupported')
  })

  it('reads the patch from gameVersion', () => {
    expect(patchFromGameVersion('16.23.712.1')).toBe('16.23')
  })
})
