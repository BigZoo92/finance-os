import { describe, expect, it } from 'bun:test'
import { getShowcaseDataset } from '../showcase/dataset'
import { datasetFromRecords } from './dataset'
import { pseudonymizeMatchIds } from './pseudonymize'
import { createRiftViews } from './views'

const showcase = getShowcaseDataset()
const records = {
  account: showcase.account,
  ranks: showcase.ranks,
  masteries: showcase.masteries,
  matches: showcase.matches.slice(0, 40),
  timelines: new Map(showcase.timelines),
  consentedDuoPuuids: showcase.consentedDuoPuuids,
  duoLabels: Object.fromEntries(showcase.consentedDuoPuuids.map(puuid => [puuid, 'Duo'])),
}
const realIds = records.matches.map(match => match.matchId)
const opaque = (matchId: string) => `pm_${matchId.split('').reverse().join('')}`

describe('published match ids are opaque', () => {
  const published = pseudonymizeMatchIds(records, opaque)
  const views = createRiftViews(datasetFromRecords(published), 'published')
  const firstPublicId = opaque(realIds[0]!)

  it('rewrites every match id carrier (matches, timelines, event ids)', () => {
    expect(published.matches.map(match => match.matchId)).toEqual(realIds.map(opaque))
    for (const [key, timeline] of published.timelines) {
      expect(key).toStartWith('pm_')
      expect(timeline.matchId).toBe(key)
      for (const event of timeline.events) expect(event.id).toStartWith(`${key}:e`)
    }
  })

  it('leaves no real Riot match id in any published view', () => {
    const payloads = [
      views.overview(),
      views.games({ limit: 100 }),
      views.game(firstPublicId, 10),
      views.similar(firstPublicId),
      views.identity(),
      views.discoveries(),
      views.progression(),
      views.museum(),
      views.lab(),
      views.duo(),
      views.heatmap('deaths'),
    ]
    const serialized = JSON.stringify(payloads)
    for (const id of realIds) expect(serialized).not.toContain(id)
    expect(serialized).toContain(firstPublicId)
  })

  it('resolves the opaque id back to the game server-side, never the real one', () => {
    expect(views.game(firstPublicId, 10)).not.toBeNull()
    expect(views.game(realIds[0]!, 10)).toBeNull()
  })

  it('does not mutate the owner records', () => {
    expect(records.matches[0]!.matchId).toBe(realIds[0]!)
    expect([...records.timelines.keys()].some(key => key.startsWith('pm_'))).toBe(false)
  })
})
