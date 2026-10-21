import { describe, expect, it } from 'bun:test'
import { RESEARCH_UNIVERSE } from '@finance-os/market-data/universe'
import { buildWorldSeed, shareClassCurrency } from './build'
import { FUND_MANAGERS, GLEIF_ISIN_MAPPINGS, REGISTRANTS, TRANSITS } from './data'
import { SEED_SOURCES } from './sources'

/** ISO 17442: an LEI's check digits make the number, read in base 36, equal 1 mod 97. */
const validLei = (lei: string) => {
  if (!/^[A-Z0-9]{18}\d{2}$/.test(lei)) return false
  const digits = lei
    .split('')
    .map(char => Number.parseInt(char, 36).toString())
    .join('')
  let remainder = 0
  for (const digit of digits) remainder = (remainder * 10 + Number(digit)) % 97
  return remainder === 1
}

/** ISO 6166: Luhn over the ISIN with letters expanded to two digits. */
const validIsin = (isin: string) => {
  if (!/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(isin)) return false
  const digits = isin
    .split('')
    .map(char => Number.parseInt(char, 36).toString())
    .join('')
  let sum = 0
  for (let index = 0; index < digits.length; index += 1) {
    let value = Number(digits[digits.length - 1 - index])
    if (index % 2 === 1) value = value * 2 > 9 ? value * 2 - 9 : value * 2
    sum += value
  }
  return sum % 10 === 0
}

describe('world seed', () => {
  const plan = buildWorldSeed()
  const of = (predicate: string) =>
    plan.statements.filter(item => item.assertion.predicate === predicate)

  it('is deterministic and every statement is a valid world statement from a dated source', () => {
    expect(buildWorldSeed()).toEqual(plan)
    for (const statement of plan.statements) {
      expect(statement.assertion.partition).toBe('world')
      expect(['AUTHORITATIVE_FACT', 'VERIFIED_FACT']).toContain(statement.assertion.status)
      expect(statement.assertion.method).not.toBe('llm_extraction')
      const source = SEED_SOURCES[statement.source]
      expect(Number.isNaN(Date.parse(source.availableAt))).toBe(false)
      expect(source.url).not.toContain('yahoo')
    }
    // One episode per source, dated by the source.
    const used = new Set<string>([
      ...plan.statements.map(item => item.source),
      ...plan.entities.map(item => item.source.split(':').at(-1) ?? ''),
    ])
    expect(plan.episodes.map(episode => episode.source as string).sort()).toEqual([...used].sort())
    for (const episode of plan.episodes) {
      expect(episode.availableAt.toISOString()).toBe(
        new Date(SEED_SOURCES[episode.source].availableAt).toISOString()
      )
    }
  })

  it('carries the verified identifiers only, with valid check digits', () => {
    for (const lei of [
      ...FUND_MANAGERS.map(item => item.lei),
      ...GLEIF_ISIN_MAPPINGS.map(item => item.lei),
      ...REGISTRANTS.map(item => item.lei),
    ]) {
      expect(validLei(lei)).toBe(true)
    }
    for (const entry of RESEARCH_UNIVERSE) if (entry.isin) expect(validIsin(entry.isin)).toBe(true)
    // Every GLEIF manager is reached from at least one mapped ISIN.
    for (const manager of FUND_MANAGERS) {
      expect(GLEIF_ISIN_MAPPINGS.some(item => (item.managerLei ?? item.lei) === manager.lei)).toBe(
        true
      )
    }
  })

  it('seeds the universe, its issuers, indices, eligibility, listings and registrants', () => {
    const counts = Object.fromEntries(
      [
        'Country',
        'Currency',
        'Regulator',
        'Venue',
        'LegalEntity',
        'Instrument',
        'Index',
        'Commodity',
        'Chokepoint',
        'Listing',
      ].map(type => [type, plan.entities.filter(entity => entity.type === type).length])
    )
    expect(counts).toEqual({
      Country: 9,
      Currency: 3,
      Regulator: 10,
      Venue: 3,
      LegalEntity: 13,
      Instrument: 26,
      Index: 13,
      Commodity: 3,
      Chokepoint: 3,
      Listing: 26,
    })
    expect(of('ISSUED_BY')).toHaveLength(13)
    expect(of('TRACKS')).toHaveLength(16)
    expect(of('ELIGIBLE_IN')).toHaveLength(13)
    expect(of('HAS_LISTING')).toHaveLength(26)
    expect(of('LISTED_ON')).toHaveLength(26)
    expect(of('TRANSITS')).toHaveLength(TRANSITS.length)
    expect(of('EXPOSED_TO')).toHaveLength(1)
    // No index weight: the factsheets that publish them forbid storing them.
    expect(plan.statements.some(item => item.assertion.subjectType === 'Index')).toBe(false)
    // Domicile of every fund: GLEIF when mapped, the ISIN prefix rule otherwise.
    const domiciles = of('DOMICILED_IN').filter(item => item.assertion.subjectType === 'Instrument')
    expect(domiciles).toHaveLength(26)
    expect(domiciles.filter(item => item.assertion.method === 'registry')).toHaveLength(13)
    expect(plan.statements.length).toBe(
      of('ISSUED_BY').length +
        of('TRACKS').length +
        of('ELIGIBLE_IN').length +
        of('HAS_LISTING').length +
        of('LISTED_ON').length +
        of('TRANSITS').length +
        of('EXPOSED_TO').length +
        of('DOMICILED_IN').length +
        of('DENOMINATED_IN').length
    )
  })

  it('quotes every curated share verbatim and names the share-class currency only when stated', () => {
    for (const statement of of('TRANSITS')) {
      expect(statement.quote?.length).toBeGreaterThan(40)
      const share = statement.assertion.properties?.share
      expect(typeof share === 'number' && share > 0 && share < 1).toBe(true)
    }
    expect(of('EXPOSED_TO')[0]?.quote).toContain('Xetra-Gold')
    expect(shareClassCurrency('iShares Core MSCI World UCITS ETF USD (Acc)')).toBe('USD')
    expect(shareClassCurrency('Amundi PEA S&P 500 UCITS ETF Acc')).toBeNull()
  })
})
