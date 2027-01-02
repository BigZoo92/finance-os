import { describe, expect, it } from 'bun:test'
import { getShowcaseDataset } from '../showcase/dataset'
import { datasetFromRecords } from './dataset'

describe('datasetFromRecords', () => {
  it('drops the games against the AI before any computation and counts them', () => {
    const showcase = getShowcaseDataset()
    const [human, bots] = showcase.matches
    const dataset = datasetFromRecords({
      account: showcase.account,
      ranks: [],
      masteries: [],
      matches: [human!, { ...bots!, queueId: 880 }],
      timelines: showcase.timelines,
      consentedDuoPuuids: [],
    })
    expect(dataset.excludedAiGames).toBe(1)
    expect(dataset.matches.map(match => match.matchId)).toEqual([human!.matchId])
    expect(dataset.timelines.has(bots!.matchId)).toBe(false)
    expect(dataset.timelines.has(human!.matchId)).toBe(true)
    expect(dataset.playerGames.map(game => game.matchId)).toEqual([human!.matchId])
    expect(dataset.population.every(row => row.matchId === human!.matchId)).toBe(true)
  })
})
