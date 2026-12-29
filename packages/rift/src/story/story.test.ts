import { describe, expect, it } from 'bun:test'
import { riftStorySchema } from '../contracts/story'
import { datasetFromRecords, datasetFromShowcase, type RiftDataset } from '../dto/dataset'
import { createRiftViews } from '../dto/views'
import type { RiftMatch } from '../model'
import { getShowcaseDataset } from '../showcase/dataset'
import { championName } from '../static/champions'
import { buildRiftStory } from './index'
import { zoneOf } from './map'

const showcase = getShowcaseDataset()
const options = { names: championName, notice: 'notice' }

const records = (matches: RiftMatch[]) => ({
  account: showcase.account,
  ranks: [],
  masteries: [],
  matches,
  timelines: showcase.timelines,
  consentedDuoPuuids: [],
})

/** The first `count` showcase matches, each rewritten for the player's side. */
const playerMatches = (
  count: number,
  shape: (index: number) => { win: boolean; wards: number }
): RiftDataset =>
  datasetFromRecords(
    records(
      showcase.matches.slice(0, count).map((match, index) => ({
        ...match,
        participants: match.participants.map(participant => {
          if (participant.puuid !== showcase.account.puuid) return participant
          const { win, wards } = shape(index)
          return { ...participant, win, controlWardsPlaced: wards }
        }),
      }))
    )
  )

const wardsAdvice = (dataset: RiftDataset) =>
  buildRiftStory(dataset, options).advice.find(item => item.id === 'control-wards')

describe('zoneOf', () => {
  const points = [
    ['base', 1000, 1000],
    ['enemy-base', 13000, 13000],
    ['top-lane', 1500, 9000],
    ['bottom-lane', 9000, 1500],
    ['middle-lane', 6000, 6200],
    ['river', 6000, 8900],
    ['jungle', 4000, 8000],
    ['enemy-jungle', 11000, 8000],
  ] as const

  it('classifies one point per zone for the blue side', () => {
    for (const [zone, x, y] of points) expect(zoneOf(x, y, false)).toBe(zone)
  })

  it('mirrors the red side so that its own base is bottom left', () => {
    for (const [zone, x, y] of points) expect(zoneOf(14850 - y, 14850 - x, true)).toBe(zone)
  })
})

describe('buildRiftStory', () => {
  it('matches the transport contract on the showcase', () => {
    const story = createRiftViews(datasetFromShowcase(showcase), 'showcase').story()
    const parsed = riftStorySchema.parse(story)
    expect(parsed.record?.games).toBe(showcase.playerGames.length)
    expect(parsed.record?.abilityCasts).toBeNull()
    expect(parsed.record?.recent).toHaveLength(30)
    expect(parsed.excluded).toEqual({ aiGames: 0, otherModes: 0 })
    expect(parsed.weekdays.reduce((total, day) => total + day.games, 0)).toBe(
      showcase.playerGames.length
    )
    expect(parsed.map.timelines).toBeGreaterThan(0)
    expect(parsed.advice.length).toBeLessThanOrEqual(4)
    for (const advice of parsed.advice) {
      expect(advice.title + advice.detail).not.toMatch(/[\u00b7\u2014;]/)
    }
  })

  it('stays empty without an eligible game and counts what it left out', () => {
    const [aram, bots, remake] = showcase.matches
    const story = buildRiftStory(
      datasetFromRecords(
        records([
          { ...aram!, queueId: 450 },
          { ...bots!, queueId: 870 },
          { ...remake!, durationS: 200 },
        ])
      ),
      options
    )
    expect(riftStorySchema.safeParse({ provenance: 'private', ...story }).success).toBe(true)
    expect(story.record).toBeNull()
    expect(story.span).toBeNull()
    expect(story.excluded).toEqual({ aiGames: 1, otherModes: 1 })
    expect(story.roles).toEqual([])
    expect(story.champions).toEqual([])
    expect(story.advice).toEqual([])
    expect(story.map.events.x).toEqual([])
    expect(story.signature.map(item => item.record)).toEqual([null, null, null, null])
  })

  it('keeps advice only from twelve games per group, solid from thirty', () => {
    const split = (size: number) =>
      playerMatches(size * 2, index =>
        index < size ? { win: true, wards: 2 } : { win: false, wards: 0 }
      )
    expect(wardsAdvice(split(11))).toBeUndefined()
    expect(wardsAdvice(split(12))).toMatchObject({ confidence: 'tentative', figure: '100 %' })
    expect(wardsAdvice(split(30))).toMatchObject({ confidence: 'solid', figure: '100 %' })
  })

  it('exposes days only once published', () => {
    const story = createRiftViews(
      datasetFromRecords(records(showcase.matches.slice(0, 60))),
      'published'
    ).story()
    expect(story.record?.recent.length).toBeGreaterThan(0)
    expect(JSON.stringify(story)).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}/)
    expect(story.advice.map(item => item.id)).not.toContain('late-night')
  })
})
