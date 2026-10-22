import { describe, expect, it } from 'bun:test'
import {
  worldFixtureEpisodeClock,
  WORLD_FIXTURE_PROBES,
  worldFixtureRows,
} from './__fixtures__/world'
import { createMemoryGraphReader } from './memory-reader'
import { edgesAsKnownAt, toEdgeVersions } from './model'
import {
  aggregateLookThrough,
  eventPropagationOf,
  instrumentEventExposuresOf,
  lookThroughOf,
  pathWeight,
} from './paths'

const edges = toEdgeVersions(worldFixtureRows(), { episodeAvailableAt: worldFixtureEpisodeClock })
const { early, late } = WORLD_FIXTURE_PROBES

const targets = (paths: ReturnType<typeof lookThroughOf>) =>
  paths.map(path => `${path.accountId}>${path.target.type}:${path.target.id}=${path.weight}`)

describe('world-1 clocks', () => {
  it('takes the public time from the statement, else its episode', () => {
    const transit = edges.find(edge => edge.predicate === 'TRANSITS')
    expect(transit).toMatchObject({
      availableFrom: '2025-06-16T14:00:00.000Z',
      recordedFrom: '2026-10-15T09:00:00.000Z',
      measure: 0.2,
    })
    const apple = edges.filter(edge => edge.subject.id === 'event:apple')
    expect(apple.map(edge => [edge.version, edge.availableFrom, edge.availableTo])).toEqual([
      [1, '2026-10-02T20:30:00.000Z', '2026-10-12T09:00:00.000Z'],
      [2, '2026-10-12T09:00:00.000Z', null],
    ])
  })

  it('LOOK-AHEAD CANARY: nothing recorded or published after T is known at T', () => {
    for (const clock of ['recorded', 'public'] as const) {
      for (const includeResearch of [false, true]) {
        const known = edgesAsKnownAt(edges, early, { clock, includeResearch })
        const ids = known.map(edge => edge.object.id)
        expect(ids).not.toContain('CANARY_PUBLIC_LATER')
        expect(ids).not.toContain('CANARY_RECORDED_LATER')
        for (const edge of known) {
          expect(Date.parse(edge.availableFrom)).toBeLessThanOrEqual(early.getTime())
          if (clock === 'recorded') {
            expect(Date.parse(edge.recordedFrom)).toBeLessThanOrEqual(early.getTime())
          }
        }
      }
    }
    // Both canaries hold once public and recorded.
    const later = edgesAsKnownAt(edges, late).map(edge => edge.object.id)
    expect(later).toContain('CANARY_PUBLIC_LATER')
    expect(later).toContain('CANARY_RECORDED_LATER')
  })

  it('answers "as recorded at T" and "as publicly known at T" differently for a backfill', () => {
    const transitAt = (clock: 'recorded' | 'public', at: Date) =>
      edgesAsKnownAt(edges, at, { clock }).some(edge => edge.predicate === 'TRANSITS')
    expect(transitAt('recorded', early)).toBe(false)
    expect(transitAt('public', early)).toBe(true)
    expect(transitAt('recorded', late)).toBe(true)
  })

  it('excludes the research partition unless asked for', () => {
    const ids = (includeResearch: boolean) =>
      edgesAsKnownAt(edges, early, { includeResearch }).map(edge => edge.object.id)
    expect(ids(false)).not.toContain('TW')
    expect(ids(true)).toContain('TW')
  })
})

describe('world-1 paths', () => {
  it('looks through holdings to countries, companies and commodities with weights', () => {
    const paths = lookThroughOf(edgesAsKnownAt(edges, early), { maxHops: 4 })
    expect(targets(paths)).toEqual([
      'cto>Commodity:crude_oil=0.6',
      'cto>Commodity:gold=1',
      'pea>Commodity:crude_oil=null',
      'pea>Country:JP=0.05',
      'pea>Country:US=0.7',
      'pea>LegalEntity:cik:0000320193=0.05',
      'pea>Country:CN=0.0085',
    ])
    const china = paths.find(path => path.target.id === 'CN')
    expect(china?.hops).toBe(4)
    expect(china?.path).toEqual([
      'Account:pea',
      'Instrument:isin:ETFW',
      'Index:index:world',
      'LegalEntity:cik:0000320193',
      'Country:CN',
    ])
    expect(china?.steps.map(step => step.predicate)).toEqual([
      'HOLDS',
      'TRACKS',
      'EXPOSED_TO',
      'EXPOSED_TO',
    ])
    // Fewer hops, fewer paths; research only on request.
    expect(lookThroughOf(edgesAsKnownAt(edges, early), { maxHops: 3 })).toHaveLength(6)
    expect(
      targets(
        lookThroughOf(edgesAsKnownAt(edges, early, { includeResearch: true }), { maxHops: 3 })
      )
    ).toContain('pea>Country:TW=0.02')
    expect(
      lookThroughOf(edgesAsKnownAt(edges, early), { maxHops: 4, accountId: 'cto' })
    ).toHaveLength(2)
  })

  it('propagates an event to the holdings it reaches, within the hop budget', () => {
    const known = edgesAsKnownAt(edges, early)
    const apple = eventPropagationOf(known, { eventKey: 'Event:event:apple', maxHops: 4 })
    expect(apple).toHaveLength(1)
    expect(apple[0]).toMatchObject({
      accountId: 'pea',
      instrumentId: 'isin:ETFW',
      affected: { type: 'LegalEntity', id: 'cik:0000320193' },
      weight: 0.05,
      hops: 4,
      path: [
        'Event:event:apple',
        'LegalEntity:cik:0000320193',
        'Index:index:world',
        'Instrument:isin:ETFW',
        'Account:pea',
      ],
    })
    expect(eventPropagationOf(known, { eventKey: 'Event:event:apple', maxHops: 3 })).toEqual([])
    expect(eventPropagationOf(known, { eventKey: 'Event:event:gold', maxHops: 4 })).toMatchObject([
      { accountId: 'cto', instrumentId: 'isin:GOLD', weight: 1, hops: 3 },
    ])
    // The chokepoint event needs the backfilled transit share.
    const hormuz = (clock: 'recorded' | 'public', at: Date) =>
      eventPropagationOf(edgesAsKnownAt(edges, at, { clock }), {
        eventKey: 'Event:event:hormuz',
        maxHops: 4,
      })
    expect(hormuz('recorded', early)).toEqual([])
    const reached = hormuz('public', early)
    expect(reached).toHaveLength(1)
    expect(reached[0]?.weight).toBeCloseTo(0.12, 12)
    expect(reached[0]?.instrumentId).toBe('isin:ENERGY')
    expect(hormuz('recorded', late)).toHaveLength(1)
    // A retracted event reaches nothing.
    expect(
      eventPropagationOf(edgesAsKnownAt(edges, late), {
        eventKey: 'Event:event:apple',
        maxHops: 4,
      })
    ).toEqual([])
  })

  it('exposes instruments to events for the market forecaster, held or not', () => {
    const exposures = (clock: 'recorded' | 'public', at: Date) =>
      instrumentEventExposuresOf(edgesAsKnownAt(edges, at, { clock }), { maxHops: 4 }).map(
        path => `${path.eventId}>${path.instrumentId}=${path.weight}@${path.hops}`
      )
    // The household account is not part of the path: one statement fewer than eventPropagationOf.
    expect(exposures('recorded', early)).toEqual(
      expect.arrayContaining(['event:apple>isin:ETFW=0.05@3', 'event:gold>isin:GOLD=1@2'])
    )
    const apple = instrumentEventExposuresOf(edgesAsKnownAt(edges, early), { maxHops: 4 }).find(
      path => path.eventId === 'event:apple'
    )
    expect(apple).toMatchObject({
      eventPublicAt: '2026-10-02T20:30:00.000Z',
      path: [
        'Event:event:apple',
        'LegalEntity:cik:0000320193',
        'Index:index:world',
        'Instrument:isin:ETFW',
      ],
    })
    // LOOK-AHEAD: the backfilled transit share is unknown on the recorded clock until recorded.
    expect(exposures('recorded', early).some(row => row.startsWith('event:hormuz'))).toBe(false)
    expect(exposures('public', early)).toContain('event:hormuz>isin:ENERGY=0.12@3')
    expect(exposures('recorded', late).some(row => row.startsWith('event:apple'))).toBe(false)
    // Fewer hops allowed, fewer instruments reached.
    expect(
      instrumentEventExposuresOf(edgesAsKnownAt(edges, early), { maxHops: 2 }).some(
        path => path.eventId === 'event:apple'
      )
    ).toBe(false)
  })

  it('weights paths and aggregates exposure by value, keeping unknown weights apart', () => {
    expect(pathWeight([{ predicate: 'TRACKS', measure: null }])).toBe(1)
    expect(pathWeight([{ predicate: 'EXPOSED_TO', measure: null }])).toBeNull()
    expect(
      pathWeight([
        { predicate: 'AFFECTS', measure: null },
        { predicate: 'HOLDS', measure: 0.5 },
      ])
    ).toBe(0.5)
    const paths = lookThroughOf(edgesAsKnownAt(edges, early), { maxHops: 3, accountId: 'pea' })
    const exposure = aggregateLookThrough(paths, () => 10_000)
    expect(exposure[0]).toMatchObject({ target: { type: 'Country', id: 'US' }, value: 7000 })
    expect(exposure.find(entry => entry.target.id === 'crude_oil')).toMatchObject({
      value: 0,
      unknownPaths: 1,
    })
  })

  it('answers the same questions through the memory reader', async () => {
    const reader = createMemoryGraphReader({ edges })
    expect(await reader.lookThrough({ knownAt: early, maxHops: 4 })).toEqual(
      lookThroughOf(edgesAsKnownAt(edges, early), { maxHops: 4 })
    )
    expect(
      await reader.eventPropagation({
        eventKey: 'Event:event:hormuz',
        knownAt: early,
        maxHops: 4,
        clock: 'public',
      })
    ).toHaveLength(1)
  })
})
