import { describe, expect, it } from 'bun:test'
import {
  getShowcaseDataset,
  SHOWCASE_DUO_NOT_CONSENTED,
  SHOWCASE_PLAYER,
} from '../showcase/dataset'
import { datasetFromRecords, datasetFromShowcase } from './dataset'
import { createRiftViews } from './views'

const dataset = datasetFromShowcase(getShowcaseDataset())
const views = createRiftViews(dataset, 'showcase')
const firstMatchId = dataset.playerGames[0]!.matchId

const everyPublicView = () => [
  views.overview(),
  views.games({}),
  views.game(firstMatchId, 10),
  views.identity(),
  views.champions(),
  views.champion(103),
  views.meta({}),
  views.builds({ role: 'BOTTOM' }),
  views.patches(),
  views.discoveries(),
  views.coach('why-losing-champion', 103),
  views.progression(),
  views.museum(),
  views.lab(),
  views.similar(firstMatchId),
  views.heatmap('deaths'),
  views.duo(),
]

describe('public allowlist projections', () => {
  const serialized = everyPublicView().map(view => JSON.stringify(view))

  it('carry provenance and a source descriptor', () => {
    for (const view of everyPublicView()) {
      expect(view?.provenance).toBe('showcase')
      expect(view?.source.kind).toBe('synthetic')
      expect(view?.source.notice).toContain("isn't endorsed by Riot Games")
    }
  })

  it('never contain a puuid or another player identity', () => {
    for (const text of serialized) {
      expect(text).not.toContain('puuid')
      expect(text).not.toContain(SHOWCASE_PLAYER.puuid)
      expect(text).not.toContain('showcase-lobby')
      expect(text).not.toContain('population-')
      expect(text).not.toMatch(/Joueur\d{4}/)
      expect(text).not.toContain(SHOWCASE_DUO_NOT_CONSENTED.gameName)
      expect(text).not.toContain(SHOWCASE_DUO_NOT_CONSENTED.puuid)
    }
  })

  it('never contain owner-private fields', () => {
    for (const text of serialized) {
      for (const field of [
        '"notes":',
        '"privateNote',
        'notebookEntries',
        'publicationEnabled',
        'ingestTarget',
        'consentedDuoPuuids',
      ]) {
        expect(text).not.toContain(field)
      }
    }
  })

  it('returns null for an unknown match', () => {
    expect(views.game('EUW1_unknown')).toBeNull()
  })
})

describe('owner dataset from records', () => {
  it('builds an owner dataset whose population excludes the owner and keeps the same views', () => {
    const showcase = getShowcaseDataset()
    const owner = datasetFromRecords({
      account: showcase.account,
      ranks: showcase.ranks,
      masteries: showcase.masteries,
      matches: showcase.matches.slice(0, 40),
      timelines: showcase.timelines,
      consentedDuoPuuids: [],
    })
    expect(owner.playerGames).toHaveLength(40)
    expect(owner.population.every(row => row.puuid !== showcase.account.puuid)).toBe(true)
    const ownerViews = createRiftViews(owner, 'published')
    expect(ownerViews.overview().provenance).toBe('published')
    expect(ownerViews.overview().source.kind).toBe('riot')
  })

  it('reports insufficient samples on a few personal games instead of faking analyses', () => {
    const showcase = getShowcaseDataset()
    const owner = datasetFromRecords({
      account: showcase.account,
      ranks: [],
      masteries: [],
      matches: showcase.matches.slice(0, 6),
      timelines: showcase.timelines,
      consentedDuoPuuids: [],
    })
    const ownerViews = createRiftViews(owner, 'private')
    expect(ownerViews.coach('improvement-axes').answer.status).toBe('insufficient-data')
    expect(
      ownerViews.overview().dna.every(dimension => dimension.status === 'insufficient-sample')
    ).toBe(true)
  })
})
