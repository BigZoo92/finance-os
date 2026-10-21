import type { AliasInput, EntityInput, EpisodeCapture } from '@finance-os/db/knowledge'
import { episodeIdOf } from '@finance-os/db/knowledge'
import type { GraphAssertionInput } from '@finance-os/db/research'
import { validateAssertion } from '@finance-os/finance-engine/knowledge'
import { RESEARCH_UNIVERSE, SEC_WATCHLIST } from '@finance-os/market-data/universe'
import {
  CHOKEPOINTS,
  COMMODITIES,
  COMMODITY_PRODUCTS,
  COUNTRIES,
  CURRENCIES,
  FUND_MANAGERS,
  GLEIF_ISIN_MAPPINGS,
  INDICES,
  REGISTRANTS,
  REGULATORS,
  TRACKED_INDEX_BY_ISIN,
  TRANSITS,
  VENUES,
} from './data'
import { SEED_SOURCES, type SeedSourceId } from './sources'

/**
 * The world seed as a deterministic plan: episodes (one per dated source),
 * entities and aliases for resolution, and `world` statements, each validated
 * against ontology `world-1` before anything is written. Same input, same
 * plan; applying it twice changes nothing.
 */

export const WORLD_SEED_VERSION = 'world-seed-1'

export type SeedStatement = {
  readonly source: SeedSourceId
  readonly assertion: Omit<GraphAssertionInput, 'episodeId'>
  /** Verbatim span of the source the statement rests on (kept as evidence). */
  readonly quote?: string
}

export type WorldSeedPlan = {
  episodes: Array<EpisodeCapture & { id: string; source: SeedSourceId }>
  entities: EntityInput[]
  aliases: AliasInput[]
  statements: SeedStatement[]
}

export class WorldSeedViolation extends Error {
  constructor(readonly violations: ReadonlyArray<{ statement: string; violations: string[] }>) {
    super(`world seed violates the ontology: ${violations.length} statement(s)`)
    this.name = 'WorldSeedViolation'
  }
}

const countryId = (code: string) => `country:${code}`
const currencyId = (code: string) => `currency:${code}`
const SEED = `seed:${WORLD_SEED_VERSION}`

const episodeOf = (source: SeedSourceId) => {
  const spec = SEED_SOURCES[source]
  const capture: EpisodeCapture = {
    sourceKind: spec.sourceKind,
    sourceRef: `${WORLD_SEED_VERSION}:${spec.id}`,
    title: spec.title,
    url: spec.url.startsWith('https://') ? spec.url : null,
    publishedAt: new Date(spec.availableAt),
    availableAt: new Date(spec.availableAt),
    firstSeenAt: new Date(spec.retrievedAt),
    rawArtifactSha256: null,
    independenceGroup: spec.independenceGroup,
    reliability: { source: spec.publisher, grade: spec.licence },
    partition: 'world',
  }
  return { ...capture, id: episodeIdOf(capture), source }
}

const fact = (
  source: SeedSourceId,
  assertion: Omit<GraphAssertionInput, 'episodeId' | 'partition'>,
  quote?: string
): SeedStatement => ({
  source,
  assertion: { ...assertion, partition: 'world' },
  ...(quote ? { quote } : {}),
})

const listingOf = (symbol: string, mic: string) => `listing:${mic}:${symbol.split('.')[0]}`

/** Share-class currency named in the official share-class name (`... UCITS ETF USD (Acc)`). */
export const shareClassCurrency = (name: string) => name.match(/\b(EUR|USD)\b/)?.[1] ?? null

export const buildWorldSeed = (): WorldSeedPlan => {
  const entities: EntityInput[] = []
  const aliases: AliasInput[] = []
  const statements: SeedStatement[] = []
  const entity = (
    id: string,
    type: string,
    name: string,
    source: SeedSourceId,
    identifiers: ReadonlyArray<[scheme: string, value: string]> = [],
    attributes: Record<string, unknown> | null = null
  ) => {
    entities.push({ id, type, name, attributes, source: `${SEED}:${source}` })
    for (const [scheme, value] of identifiers) {
      aliases.push({ entityId: id, scheme, value, source: `${SEED}:${source}` })
    }
  }

  for (const country of COUNTRIES) {
    entity(countryId(country.code), 'Country', country.name, 'iso-standards', [
      ['ISO_COUNTRY', country.code],
    ])
  }
  for (const currency of CURRENCIES) {
    entity(currencyId(currency.code), 'Currency', currency.name, 'iso-standards', [
      ['ISO_CURRENCY', currency.code],
    ])
  }
  for (const regulator of REGULATORS) {
    entity(regulator.id, 'Regulator', regulator.name, 'regulators', [['NAME', regulator.acronym]], {
      jurisdiction: regulator.jurisdiction,
      url: regulator.url,
    })
  }
  for (const venue of VENUES) {
    entity(`venue:${venue.mic}`, 'Venue', venue.name, 'iso-standards', [['MIC', venue.mic]])
    statements.push(
      fact('iso-standards', {
        subjectType: 'Venue',
        subjectId: `venue:${venue.mic}`,
        predicate: 'DOMICILED_IN',
        objectType: 'Country',
        objectId: countryId(venue.country),
        properties: { name: venue.name, basis: 'ISO 10383 MIC country' },
        status: 'VERIFIED_FACT',
        method: 'curated',
      })
    )
  }
  for (const manager of FUND_MANAGERS) {
    entity(`lei:${manager.lei}`, 'LegalEntity', manager.name, 'gleif-golden-copy', [
      ['LEI', manager.lei],
    ])
    statements.push(
      fact('gleif-golden-copy', {
        subjectType: 'LegalEntity',
        subjectId: `lei:${manager.lei}`,
        predicate: 'DOMICILED_IN',
        objectType: 'Country',
        objectId: countryId(manager.jurisdiction),
        properties: {
          name: manager.name,
          basis: 'GLEIF jurisdiction',
          gleifLastUpdate: manager.lastUpdate,
        },
        status: 'AUTHORITATIVE_FACT',
        method: 'registry',
      })
    )
  }
  for (const watched of SEC_WATCHLIST) {
    const registrant = REGISTRANTS.find(item => item.cik === watched.cik)
    if (!registrant) continue
    const id = `cik:${watched.cik}`
    entity(
      id,
      'LegalEntity',
      watched.name,
      'sec-company-tickers',
      [
        ['CIK', watched.cik],
        ['TICKER', registrant.ticker],
        ['LEI', registrant.lei],
        ['NAME', registrant.gleifLegalName],
      ],
      { gleifJurisdiction: registrant.gleifJurisdiction }
    )
    statements.push(
      fact('gleif-golden-copy', {
        subjectType: 'LegalEntity',
        subjectId: id,
        predicate: 'DOMICILED_IN',
        objectType: 'Country',
        objectId: countryId('US'),
        properties: {
          name: watched.name,
          basis: 'GLEIF jurisdiction of the record matched by exact legal name',
          lei: registrant.lei,
          jurisdiction: registrant.gleifJurisdiction,
        },
        // The LEI is linked by legal name (GLEIF holds no CIK): verified, not authoritative.
        status: 'VERIFIED_FACT',
        method: 'registry',
      })
    )
  }
  for (const index of INDICES) {
    entity(
      index.id,
      'Index',
      index.name,
      'research-universe',
      index.universeIds.map(id => ['UNIVERSE_ID', id] as [string, string])
    )
  }
  for (const commodity of COMMODITIES)
    entity(commodity.id, 'Commodity', commodity.name, 'iso-standards')
  for (const chokepoint of CHOKEPOINTS) {
    entity(chokepoint.id, 'Chokepoint', chokepoint.name, 'eia-hormuz-2025')
  }

  for (const fund of RESEARCH_UNIVERSE) {
    if (fund.isin === null || fund.kind !== 'etf') continue
    const id = `isin:${fund.isin}`
    const mapping = GLEIF_ISIN_MAPPINGS.find(item => item.isin === fund.isin)
    entity(id, 'Instrument', fund.name, 'research-universe', [['ISIN', fund.isin]], {
      kind: fund.kind,
      assetClass: fund.assetClass,
      distribution: fund.distribution,
      ...(mapping ? { gleifLei: mapping.lei, gleifLegalName: mapping.legalName } : {}),
    })
    statements.push(
      mapping
        ? fact('gleif-golden-copy', {
            subjectType: 'Instrument',
            subjectId: id,
            predicate: 'DOMICILED_IN',
            objectType: 'Country',
            objectId: countryId(mapping.jurisdiction),
            properties: {
              name: fund.name,
              basis: 'GLEIF jurisdiction of the ISIN LEI',
              lei: mapping.lei,
            },
            status: 'AUTHORITATIVE_FACT',
            method: 'registry',
          })
        : fact('iso-standards', {
            subjectType: 'Instrument',
            subjectId: id,
            predicate: 'DOMICILED_IN',
            objectType: 'Country',
            objectId: countryId(fund.isin.slice(0, 2)),
            properties: { name: fund.name, basis: 'ISO 6166 ISIN country prefix' },
            status: 'VERIFIED_FACT',
            method: 'rule',
          })
    )
    if (mapping) {
      statements.push(
        fact('gleif-golden-copy', {
          subjectType: 'Instrument',
          subjectId: id,
          predicate: 'ISSUED_BY',
          objectType: 'LegalEntity',
          objectId: `lei:${mapping.managerLei ?? mapping.lei}`,
          properties: {
            basis: mapping.managerLei ? 'GLEIF fund-manager of the ISIN LEI' : 'GLEIF ISIN issuer',
            isinLei: mapping.lei,
          },
          status: 'AUTHORITATIVE_FACT',
          method: 'registry',
        })
      )
    }
    const currency = shareClassCurrency(fund.name)
    if (currency) {
      statements.push(
        fact('research-universe', {
          subjectType: 'Instrument',
          subjectId: id,
          predicate: 'DENOMINATED_IN',
          objectType: 'Currency',
          objectId: currencyId(currency),
          properties: { basis: 'share-class currency named in the official share-class name' },
          status: 'VERIFIED_FACT',
          method: 'rule',
        })
      )
    }
    if (fund.peaEligible === true) {
      statements.push(
        fact('research-universe', {
          subjectType: 'Instrument',
          subjectId: id,
          predicate: 'ELIGIBLE_IN',
          objectType: 'Wrapper',
          objectId: 'PEA',
          properties: { evidence: fund.verified.peaEligible, checkedOn: fund.verified.listing },
          status: 'VERIFIED_FACT',
          method: 'curated',
        })
      )
    }
    const tracked = TRACKED_INDEX_BY_ISIN[fund.isin]
    if (tracked) {
      statements.push(
        fact('research-universe', {
          subjectType: 'Instrument',
          subjectId: id,
          predicate: 'TRACKS',
          objectType: 'Index',
          objectId: tracked,
          properties: { basis: 'index named in the official share-class name' },
          status: 'VERIFIED_FACT',
          method: 'curated',
        })
      )
    }
    const symbol = fund.providers.eodhd
    const mic = fund.calendar
    if (symbol && VENUES.some(venue => venue.mic === mic)) {
      const listing = listingOf(symbol, mic)
      entity(listing, 'Listing', `${symbol.split('.')[0]} (${mic})`, 'research-universe', [
        ['TICKER_MIC', `${symbol.split('.')[0]}:${mic}`],
      ])
      statements.push(
        fact('research-universe', {
          subjectType: 'Instrument',
          subjectId: id,
          predicate: 'HAS_LISTING',
          objectType: 'Listing',
          objectId: listing,
          properties: { tradingCurrency: fund.currency, observedOn: fund.verified.listing },
          status: 'VERIFIED_FACT',
          method: 'curated',
        }),
        fact('research-universe', {
          subjectType: 'Listing',
          subjectId: listing,
          predicate: 'LISTED_ON',
          objectType: 'Venue',
          objectId: `venue:${mic}`,
          status: 'VERIFIED_FACT',
          method: 'curated',
        })
      )
    }
  }

  for (const transit of TRANSITS) {
    const commodity = COMMODITIES.find(item => item.id === transit.commodity)
    statements.push(
      fact(
        transit.source,
        {
          subjectType: 'Commodity',
          subjectId: transit.commodity,
          predicate: 'TRANSITS',
          objectType: 'Chokepoint',
          objectId: transit.chokepoint,
          properties: {
            name: commodity?.name ?? transit.commodity,
            share: transit.share,
            basis: transit.basis,
            period: transit.period,
            statedAs: transit.statedAs,
          },
          status: 'VERIFIED_FACT',
          method: 'curated',
        },
        transit.quote
      )
    )
  }
  for (const product of COMMODITY_PRODUCTS) {
    statements.push(
      fact(
        'xetra-gold-issuer',
        {
          subjectType: 'Instrument',
          subjectId: `isin:${product.isin}`,
          predicate: 'EXPOSED_TO',
          objectType: 'Commodity',
          objectId: product.commodity,
          properties: {
            weight: 1,
            basis: 'physically backed, delivery right stated by the issuer',
          },
          status: 'AUTHORITATIVE_FACT',
          method: 'issuer_file',
        },
        product.quote
      )
    )
  }

  const typeOf = new Map(entities.map(item => [item.id, item.type]))
  const violations = statements.flatMap(statement => {
    const found = validateAssertion({
      subjectType: statement.assertion.subjectType,
      predicate: statement.assertion.predicate,
      objectType: statement.assertion.objectType,
      partition: statement.assertion.partition,
      method: statement.assertion.method,
      status: statement.assertion.status,
    })
    // Every object of the seed is a registered entity (wrappers live in the household journal).
    const objectId = statement.assertion.objectId ?? ''
    if (
      statement.assertion.objectType !== 'Wrapper' &&
      typeOf.get(objectId) !== statement.assertion.objectType
    ) {
      found.push('range')
    }
    return found.length === 0
      ? []
      : [
          {
            statement: `${statement.assertion.subjectId} ${statement.assertion.predicate} ${objectId}`,
            violations: found,
          },
        ]
  })
  if (violations.length > 0) throw new WorldSeedViolation(violations)

  const sources = [...new Set(statements.map(statement => statement.source))]
  for (const item of entities) {
    const source = item.source.slice(SEED.length + 1) as SeedSourceId
    if (!sources.includes(source)) sources.push(source)
  }
  return {
    episodes: sources.sort().map(episodeOf),
    entities,
    aliases,
    statements,
  }
}
