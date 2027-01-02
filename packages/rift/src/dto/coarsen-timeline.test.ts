import { describe, expect, it } from 'bun:test'
import { getShowcaseDataset } from '../showcase/dataset'
import { datasetFromRecords } from './dataset'
import { createRiftViews } from './views'

// A real Riot timeline ends on the exact millisecond the nexus falls: the last frame and
// the last events would reveal the duration in seconds (contract §9).
const showcase = getShowcaseDataset()
const match = showcase.matches[0]!
const source = showcase.timelines.get(match.matchId)!
const exactEnd = 1_805_123
const timeline = {
  ...source,
  frames: [
    ...source.frames.slice(0, -1),
    { ...source.frames[source.frames.length - 1]!, timestampMs: exactEnd },
  ],
  events: source.events
    .filter(event => event.type === 'CHAMPION_KILL' || event.type === 'BUILDING_KILL')
    .map((event, index, all) => ({
      ...event,
      timestampMs: index === all.length - 1 ? exactEnd - 321 : 60_000 + index * 1_111 + 7,
    })),
}
const build = (provenance: 'published' | 'private') =>
  createRiftViews(
    datasetFromRecords({
      account: showcase.account,
      ranks: showcase.ranks,
      masteries: showcase.masteries,
      matches: [match],
      timelines: new Map([[match.matchId, timeline]]),
      consentedDuoPuuids: showcase.consentedDuoPuuids,
    }),
    provenance
  ).game(match.matchId, 10)?.replay

describe('replay timestamps of a published projection', () => {
  it('end on a whole minute and carry no event past it', () => {
    const replay = build('published')!
    const end = replay.frameTimestamps[replay.frameTimestamps.length - 1]!
    expect(end % 60_000).toBe(0)
    for (const event of replay.events) {
      expect(event.timestampMs % 1000).toBe(0)
      expect(event.timestampMs).toBeLessThanOrEqual(end)
    }
    const last = replay.events[replay.events.length - 1]!
    expect(last.timestampMs).toBe(end)
  })

  it('stay exact in the owner view', () => {
    const replay = build('private')!
    expect(replay.frameTimestamps[replay.frameTimestamps.length - 1]).toBe(exactEnd)
    expect(replay.events[replay.events.length - 1]!.timestampMs).toBe(exactEnd - 321)
  })
})
