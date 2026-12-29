import type { RiftStoryDto } from '@finance-os/rift/story-contract'
import { describe, expect, it } from 'vitest'
import { emptyStory, fullStory, showcaseStory } from '../fixtures/story.fixture'
import { championAt } from '../kit'
import { adviceCards, adviceTitle } from './advice'
import { boardDuels, boardPage, championRows, globeRows, roleRows, weekdayBars } from './board'
import { championPage } from './champion'
import { coverOrigin, coverSentence } from './cover'
import { goldPage, goldSentence, mapPage } from './map'

/** Non-breaking spaces read as spaces in the expectations. */
const plain = (text: string | null | undefined) => text?.replaceAll('\u00a0', ' ')

describe('cover', () => {
  it('sums the record up and dates it', () => {
    expect(plain(coverSentence(fullStory))).toBe(
      '1 200 parties, 55 % de victoires contre de vrais joueurs. Choisis une lettre.'
    )
    expect(coverOrigin(fullStory)).toBe('Du 1er mars au 9 avril 2031')
  })

  it('says a demonstration is one', () => {
    expect(coverSentence(showcaseStory)).not.toContain('vrais joueurs')
    expect(coverOrigin(showcaseStory)).toBe('Parties de démonstration')
  })

  it('claims nothing without a record', () => {
    expect(coverSentence(emptyStory)).toBe('Quatre lettres, quatre champions. Choisis une lettre.')
    expect(coverOrigin(emptyStory)).toBeNull()
  })
})

describe('board', () => {
  const caption = (story: RiftStoryDto, pick: number | null = null) => {
    const page = boardPage(story, pick)
    return plain(page.kind === 'record' ? page.caption : page.note)
  }

  it('mentions the games against the AI only when there are some', () => {
    expect(caption(fullStory)).toBe(
      'parties entre joueurs, du 1er mars au 9 avril 2031. 7 parties contre l’IA mises à part.'
    )
    expect(caption(showcaseStory)).toBe('parties de démonstration, du 1er mars au 9 avril 2031.')
    expect(caption(emptyStory)).toBe(
      'Aucune partie éligible pour l’instant. 1 partie contre l’IA mise à part.'
    )
  })

  it('shows the picked champion, or its official figures when it was never played', () => {
    expect(boardPage(fullStory, 0)).toMatchObject({ kind: 'record', games: '40' })
    expect(caption(fullStory, 1)).toBe('partie avec Gwen')
    expect(boardPage(fullStory, 3)).toMatchObject({ kind: 'official', champion: { key: 'twitch' } })
    expect(caption(fullStory, 3)).toBe('Aucune partie avec Twitch, voici ses chiffres officiels.')
  })

  it('keeps the sample next to every rate', () => {
    expect(championRows(fullStory).map(({ value, width }) => [value, width])).toEqual([
      ['26/40', 100],
      ['1/10', 25],
    ])
    // Four games on a role say nothing.
    expect(roleRows(fullStory).map(({ value }) => plain(value))).toEqual(['65 % sur 40'])
    expect(boardDuels(fullStory, null).map(({ value }) => value)).toEqual(['3/4', '1/4'])
    expect(boardDuels(fullStory, 3)).toEqual([])
  })

  it('measures the week against its busiest day', () => {
    const days = weekdayBars(fullStory)
    expect(days.map(({ height, won }) => [height, won]).slice(0, 3)).toEqual([
      [50, 50],
      [100, 25],
      [0, 0],
    ])
    expect(days.map(({ label }) => plain(label)).slice(1, 4)).toEqual([
      'Mardi, 5 victoires sur 20',
      'Mercredi, aucune partie',
      'Jeudi, 1 victoire sur 1',
    ])
  })

  it('always covers the globe', () => {
    expect(globeRows(fullStory, false).length).toBeGreaterThanOrEqual(7)
    expect(plain(globeRows(fullStory, false)[0]?.text)).toBe('Jax 65 %')
    expect(globeRows(emptyStory, true)[0]?.text).toBe('Jax')
  })
})

describe('champion', () => {
  it('names the opponent who resists, with the sample', () => {
    const { record, insight } = championPage(fullStory, championAt(0))
    expect(insight.title).toBe('Darius te résiste')
    expect(plain(insight.text)).toBe(
      '1 victoire en 4 parties contre Darius. Face à Garen, tu en gagnes 3 sur 4.'
    )
    expect(record?.casts?.map(({ value, share }) => [value, share])).toEqual([
      ['40', 1],
      ['20', 0.5],
      ['10', 0.25],
      ['4,5', 0.1125],
    ])
  })

  it('tells the best game without a hard duel, and draws no trend from one game', () => {
    const { record, insight } = championPage(fullStory, championAt(1))
    expect(insight).toEqual({
      kicker: 'Ta meilleure partie',
      title: '12/0/9, ta plus belle',
      text: 'Le 9 mars, contre Ahri. Partie gagnée.',
    })
    expect(record?.tiles[0]).toEqual({ value: '1', label: 'partie' })
    expect(record?.recent).toEqual([])
  })

  it('leaves unknown casts out and falls back to the official kit', () => {
    expect(championPage(fullStory, championAt(2)).record?.casts).toBeNull()
    expect(championPage(fullStory, championAt(3))).toMatchObject({
      record: null,
      insight: { kicker: 'Conseil officiel' },
    })
  })
})

describe('map', () => {
  it('counts the events and names the dangerous zone', () => {
    const page = mapPage(fullStory)
    expect(plain(page?.title)).toBe('2 morts, 1 élimination')
    expect(page?.text).toBe('La rivière te prend 30 de tes 50 morts avant la quatorzième minute.')
    expect(page?.zones.map(plain)).toEqual(['La rivière : 30 morts', 'Ta jungle : 1 mort'])
    expect(page?.lastMinute).toBe(38)
  })

  it('filters by the champions that are on the map', () => {
    expect(mapPage(fullStory)?.champions.map(({ name }) => name)).toEqual(['Jax', 'Qiyana'])
    expect(mapPage(showcaseStory)?.champions.map(({ name }) => name)).toEqual(['Ahri'])
    expect(mapPage(emptyStory)).toBeNull()
  })

  it('stops a gold curve where the games are too few', () => {
    const gold = goldPage(fullStory)
    expect(gold?.wins).toMatch(/^M0 60\.0L10 .*L300 8\.0$/)
    expect(gold?.losses).toMatch(/L200 \d+\.\d$/)
    expect(plain(gold?.samples)).toBe('18 victoires, 12 défaites')
    expect(goldPage(emptyStory)).toBeNull()
  })

  it('says the gold lead of a minute, or that nobody knows', () => {
    expect(plain(goldSentence(fullStory, 20))).toBe(
      'À 20 min : +1 000 or dans tes victoires, -500 dans tes défaites.'
    )
    expect(goldSentence(fullStory, 28)).toBe('Trop peu de parties aussi longues.')
  })
})

describe('advice', () => {
  it('puts the own advice first, with its confidence, and completes it to four', () => {
    const cards = adviceCards(fullStory)
    expect(cards.map(({ badge }) => badge)).toEqual([
      'Solide',
      'À confirmer',
      'Conseil officiel, Qiyana',
      'Conseil officiel, Twitch',
    ])
    expect(cards[0]?.title).toBe('Prends huit sbires d’avance')
    expect(plain(cards[0]?.figure)).toBe('70 %')
  })

  it('does not claim to come from games that do not exist', () => {
    expect(adviceTitle(fullStory)).toBe('Ce que tes parties conseillent')
    expect(adviceTitle(emptyStory)).toBe('Quatre choses à retenir')
    expect(adviceCards(emptyStory)).toHaveLength(4)
  })
})
