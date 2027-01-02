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

describe('published projections do not pin a match in time', () => {
  const showcase = getShowcaseDataset()
  const records = {
    account: showcase.account,
    ranks: showcase.ranks,
    masteries: showcase.masteries,
    matches: showcase.matches.slice(0, 60),
    timelines: showcase.timelines,
    consentedDuoPuuids: showcase.consentedDuoPuuids,
  }
  const viewsOf = (provenance: 'published' | 'private') => {
    const built = createRiftViews(datasetFromRecords(records), provenance)
    const matchId = built.games({ limit: 1 }).items[0]!.matchId
    return {
      built,
      payloads: [
        built.overview(),
        built.games({ limit: 100 }),
        built.game(matchId, 10),
        built.identity(),
        built.champions(),
        built.champion(103),
        built.meta({}),
        built.patches(),
        built.discoveries(),
        built.progression(),
        built.museum(),
        built.lab(),
        built.similar(matchId),
        built.duo(),
      ],
    }
  }
  const exactStart = new Set(records.matches.map(match => match.startedAt))

  it('carry calendar days only, never a time of day', () => {
    const text = JSON.stringify(viewsOf('published').payloads)
    expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}/)
    expect(text).toMatch(/"startedAt":"\d{4}-\d{2}-\d{2}"/)
    expect(text).toMatch(/"lastPlayTime":"\d{4}-\d{2}-\d{2}"/)
  })

  it('carry durations in whole minutes, never exact seconds', () => {
    const { built } = viewsOf('published')
    for (const game of built.games({ limit: 100 }).items) {
      expect(Number.isInteger(game.durationMin)).toBe(true)
    }
    const detail = built.game(built.games({ limit: 1 }).items[0]!.matchId, 10)
    expect(detail?.replay?.durationS ?? 0).toBeGreaterThan(0)
    expect((detail?.replay?.durationS ?? 1) % 60).toBe(0)
    const durationRecords = built
      .museum()
      .records.filter(item => item.id === 'longest' || item.id === 'fastest-win')
    expect(durationRecords.length).toBe(2)
    for (const record of durationRecords) expect(record.value).toMatch(/ min 00$/)
  })

  it('keep the chronological order of games within a day', () => {
    const published = viewsOf('published').built.games({ limit: 100 }).items
    const exact = viewsOf('private').built.games({ limit: 100 }).items
    expect(published.map(game => game.kills)).toEqual(exact.map(game => game.kills))
  })

  it('leave the owner private view exact', () => {
    const { built } = viewsOf('private')
    for (const game of built.games({ limit: 100 }).items) {
      expect(exactStart.has(game.startedAt)).toBe(true)
    }
    expect(JSON.stringify(built.overview())).toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/)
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

  describe('champion names', () => {
    const showcase = getShowcaseDataset()
    const unknownId = 9999
    const build = (championNames?: ReadonlyMap<number, string>) =>
      createRiftViews(
        datasetFromRecords({
          account: showcase.account,
          ranks: [],
          masteries: [
            {
              championId: unknownId,
              championLevel: 7,
              championPoints: 1000,
              lastPlayTime: '2026-12-01',
            },
          ],
          matches: showcase.matches.slice(0, 40),
          timelines: showcase.timelines,
          consentedDuoPuuids: [],
          ...(championNames ? { championNames } : {}),
        }),
        'private'
      )
    const masteryName = (built: ReturnType<typeof build>) =>
      built.champions().masteries.find(item => item.championId === unknownId)?.name

    it('uses the Data Dragon catalog for ids the static list does not know', () => {
      const first = showcase.playerGames[0]?.championId ?? 0
      const built = build(
        new Map([
          [unknownId, 'Nouvelle Championne'],
          [first, 'Nom Du Catalogue'],
        ])
      )
      expect(masteryName(built)).toBe('Nouvelle Championne')
      expect(
        built.games({ limit: 100 }).items.some(game => game.championName === 'Nom Du Catalogue')
      ).toBe(true)
    })

    it('falls back to the static list when the catalog is missing or empty', () => {
      expect(masteryName(build())).toBe(`Champion ${unknownId}`)
      expect(masteryName(build(new Map()))).toBe(`Champion ${unknownId}`)
      const built = build(new Map())
      const first = built.games({ limit: 1 }).items[0]!
      expect(first.championName).not.toMatch(/^Champion \d+$/)
    })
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
