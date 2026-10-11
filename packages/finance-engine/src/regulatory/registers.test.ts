/**
 * Parsers against real excerpts of the official registers, transcribed field
 * by field on 2026-10-10 (public regulatory data, no personal data):
 * - fixtures/esma-casps.excerpt.csv and fixtures/esma-emtwp.excerpt.csv:
 *   https://www.esma.europa.eu/sites/default/files/2024-12/CASPS.csv and
 *   https://www.esma.europa.eu/sites/default/files/2024-12/EMTWP.csv
 *   (ESMA interim MiCA register, page updated 2026-10-07);
 * - fixtures/amf-psan-casp.excerpt.csv: AMF export on data.gouv.fr,
 *   https://www.data.gouv.fr/api/1/datasets/r/e03f8899-2499-4826-aaae-6842f520bdac
 *   (export_od_listepsan_20261008094500_20261009100501.csv, published 2026-10-08).
 */
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { parseCsv } from './csv'
import {
  emtSymbolCandidates,
  normalizeEntityName,
  parseAmfCryptoRegisters,
  parseEsmaCaspRegister,
  parseEsmaEmtRegister,
  RegisterParseError,
  toIsoDate,
} from './registers'

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')

const BOM = String.fromCharCode(0xfeff)
const REPLACEMENT = String.fromCharCode(0xfffd)

const byName = <T extends { entityName: string }>(entries: readonly T[], name: string) => {
  const entry = entries.find(candidate => candidate.entityName === name)
  if (!entry) throw new Error(`no entry ${name}`)
  return entry
}

const parseError = (run: () => unknown) => {
  try {
    run()
  } catch (error) {
    if (error instanceof RegisterParseError) return error.code
    throw error
  }
  throw new Error('expected a RegisterParseError')
}

describe('parseCsv', () => {
  it('reads quoted delimiters, doubled quotes, line breaks, CRLF and a BOM', () => {
    const { rows, unterminatedQuote } = parseCsv(
      `${BOM}a,b,c\r\n"x, y","say ""hi""","line 1\nline 2"\r\n\r\nlast,,\n`,
      ','
    )
    expect(unterminatedQuote).toBe(false)
    expect(rows).toEqual([
      ['a', 'b', 'c'],
      ['x, y', 'say "hi"', 'line 1\nline 2'],
      ['last', '', ''],
    ])
  })

  it('keeps a stray quote of an unquoted field and flags a truncated quoted field', () => {
    expect(parseCsv('a;b"c;"d"e\n', ';').rows).toEqual([['a', 'b"c', 'de']])
    expect(parseCsv('a,"never closed\n', ',').unterminatedQuote).toBe(true)
  })
})

describe('normalization', () => {
  it('folds accents and punctuation and drops trailing legal forms', () => {
    expect(normalizeEntityName('Société Générale - Forge')).toBe('societe generale forge')
    expect(normalizeEntityName('Bitstamp Europe S.A.')).toBe('bitstamp europe')
    expect(normalizeEntityName('AIEU Services Limited S.A.')).toBe('aieu services')
    expect(normalizeEntityName('Quantoz Payments B.V')).toBe('quantoz payments')
    expect(normalizeEntityName('BINANCE France SAS')).toBe('binance france')
    expect(normalizeEntityName('Revolut Digital Assets (Europe) Ltd')).toBe(
      normalizeEntityName('REVOLUT DIGITAL ASSETS EUROPE LTD')
    )
    // Undecodable bytes of the ESMA file (smart quotes) become separators.
    expect(
      normalizeEntityName(`Kraken Digital Asset Exchange (${REPLACEMENT}Kraken${REPLACEMENT})`)
    ).toBe('kraken digital asset exchange kraken')
    expect(normalizeEntityName('SAS')).toBe('sas')
  })

  it('reads ESMA and AMF dates and rejects impossible ones', () => {
    expect(toIsoDate('28/04/2025')).toBe('2025-04-28')
    expect(toIsoDate('2026-07-02')).toBe('2026-07-02')
    expect(toIsoDate('31/02/2026')).toBeNull()
    expect(toIsoDate('n/a')).toBeNull()
  })
})

describe('parseEsmaCaspRegister', () => {
  const register = parseEsmaCaspRegister(fixture('esma-casps.excerpt.csv'))

  it('extracts identity, status and MiCA services', () => {
    expect(register.register).toBe('esma_casp_interim')
    expect(register.entries).toHaveLength(4)
    expect(register.warnings).toEqual([])

    const tradeRepublic = byName(register.entries, 'Trade Republic Bank GmbH')
    expect(tradeRepublic).toMatchObject({
      lei: '5299009IFX1XTKDY4568',
      nationalId: null,
      country: 'DE',
      status: 'authorized',
      services: ['custody', 'execution', 'reception_transmission', 'transfer'],
      tokenSymbol: null,
    })
    expect(tradeRepublic.raw.ac_authorisationNotificationDate).toBe('28/04/2025')
    expect(Object.keys(tradeRepublic.raw)).not.toContain('')

    expect(byName(register.entries, 'Interactive Brokers Ireland Limited')).toMatchObject({
      lei: '5493001B9LDFCQUY9273',
      country: 'IE',
      status: 'authorized',
      services: ['reception_transmission'],
    })
    expect(byName(register.entries, 'COINHOUSE SAS').services).toEqual([
      'custody',
      'exchange_for_funds',
      'exchange_for_crypto',
      'execution',
      'advice',
      'portfolio_management',
      'transfer',
    ])
    expect(byName(register.entries, 'Interactive Brokers Ireland Limited').raw.ae_address).toBe(
      'Floors 6 & 7, 91/92 N Wall Quay, North Wall, Dublin, D01 H7V7'
    )
  })

  it('keeps a withdrawn authorisation as a withdrawn entry', () => {
    expect(byName(register.entries, 'Decubate B.V.')).toMatchObject({
      status: 'withdrawn',
      services: ['custody', 'execution', 'placing'],
    })
  })

  it('refuses a changed layout, an empty file and a truncated file', () => {
    expect(parseError(() => parseEsmaCaspRegister('<!doctype html><html></html>'))).toBe(
      'missing_columns'
    )
    const header = fixture('esma-casps.excerpt.csv').split('\n')[0] ?? ''
    expect(parseError(() => parseEsmaCaspRegister(`${header}\n`))).toBe('empty_register')
    expect(parseError(() => parseEsmaCaspRegister(`${header}\nAMF,FR,"Truncated SAS,969500`))).toBe(
      'unterminated_quote'
    )
  })
})

describe('parseEsmaEmtRegister', () => {
  const register = parseEsmaEmtRegister(fixture('esma-emtwp.excerpt.csv'))

  it('derives token symbols from the white paper URL or label', () => {
    expect(register.register).toBe('esma_emt')
    expect(register.entries).toHaveLength(5)
    expect(register.entries.map(entry => [entry.entityName, entry.tokenSymbol])).toEqual([
      ['Paxos Issuance Europe Oy', 'USDG'],
      ['Circle Internet Financial Europe SAS', 'EURC'],
      ['Circle Internet Financial Europe SAS', 'USDC'],
      ['AIEU Services Limited S.A.', null],
      ['Quantoz Payments B.V', 'EURQ'],
    ])
    expect(register.entries.every(entry => entry.tokenName === null)).toBe(true)
  })

  it('extracts issuer identity and keeps quoted comments intact', () => {
    const usdc = register.entries[2]
    expect(usdc).toMatchObject({
      lei: '969500OYUDADGZKCR583',
      country: 'FR',
      status: 'authorized',
    })
    expect(usdc?.raw.ae_DTI_FFG).toBe('TJWK5QTRK')
    expect(String(usdc?.raw.wp_comments).endsWith('compliant WP"')).toBe(true)
    // `n/a` is not an end date.
    expect(byName(register.entries, 'AIEU Services Limited S.A.').status).toBe('authorized')
  })

  it('never reads a symbol out of prose comments', () => {
    expect(
      emtSymbolCandidates({
        wp_url: 'https://example.eu/whitepaper',
        wp_comments: 'Replaces the USDT liquidity pool on the platform from next quarter',
      })
    ).not.toContain('USDT')
    expect(emtSymbolCandidates({ wp_url: 'paxos.com/EEA', wp_comments: 'CHFAU, V1.2' })).toEqual([
      'CHFAU',
      'V1',
      '2',
      'EEA',
    ])
  })
})

describe('parseAmfCryptoRegisters', () => {
  const parsed = parseAmfCryptoRegisters(fixture('amf-psan-casp.excerpt.csv'))

  it('splits the export into the white list and the struck-off list', () => {
    expect(parsed.publishedOn).toBe('2026-10-08')
    expect(parsed.whitelist.register).toBe('amf_casp_whitelist')
    expect(parsed.struckOff.register).toBe('amf_psan_struck_off')
    expect(parsed.whitelist.entries.map(entry => entry.entityName)).toEqual([
      'TRADE REPUBLIC BANK GMBH',
      'INTERACTIVE BROKERS IRELAND LIMITED',
      'COINHOUSE SAS',
    ])
    expect(parsed.struckOff.entries.map(entry => entry.entityName)).toEqual([
      'BINANCE France SAS',
      'COINHOUSE SAS',
      'COINHOUSE CUSTODY SERVICES SAS',
    ])
  })

  it('groups the service rows of each authorisation', () => {
    const binance = byName(parsed.struckOff.entries, 'BINANCE France SAS')
    expect(binance).toMatchObject({
      lei: null,
      nationalId: 'E2022-037',
      country: 'FR',
      status: 'struck_off',
      services: ['custody', 'trading_platform', 'exchange_for_funds', 'exchange_for_crypto'],
    })
    expect(binance.raw).toMatchObject({
      date_fin_autorisation: '2026-07-02',
      motif_fin_autorisation: 'Radiation pour arrêt d’activité',
      statut: 'Radié',
    })
    // Contact details and the export date stay out of the stored entry.
    expect(Object.keys(binance.raw)).not.toContain('email')
    expect(Object.keys(binance.raw)).not.toContain('telephone')
    expect(Object.keys(binance.raw)).not.toContain('date_de_publication')

    expect(byName(parsed.whitelist.entries, 'TRADE REPUBLIC BANK GMBH')).toMatchObject({
      lei: '5299009IFX1XTKDY4568',
      nationalId: null,
      country: 'DE',
      status: 'authorized',
      services: ['custody', 'execution', 'reception_transmission', 'transfer'],
    })
    expect(byName(parsed.whitelist.entries, 'COINHOUSE SAS')).toMatchObject({
      nationalId: 'A2026-013',
      status: 'authorized',
      services: ['custody', 'exchange_for_funds'],
    })
  })

  it('tells a lapse caused by a MiCA authorisation from a real striking-off', () => {
    const statuses = parsed.struckOff.entries.map(entry => [entry.entityName, entry.status])
    expect(statuses).toEqual([
      ['BINANCE France SAS', 'struck_off'],
      ['COINHOUSE SAS', 'superseded_by_mica'],
      ['COINHOUSE CUSTODY SERVICES SAS', 'struck_off'],
    ])
  })

  it('yields the same entries when the export rows are reordered', () => {
    const [header = '', ...rows] = fixture('amf-psan-casp.excerpt.csv').trimEnd().split('\n')
    const reordered = parseAmfCryptoRegisters([header, ...rows.reverse()].join('\n'))
    const rawOf = (entries: ReadonlyArray<{ raw: Record<string, unknown> }>) =>
      entries.map(entry => JSON.stringify(entry.raw)).sort()
    expect(rawOf(reordered.whitelist.entries)).toEqual(rawOf(parsed.whitelist.entries))
    expect(rawOf(reordered.struckOff.entries)).toEqual(rawOf(parsed.struckOff.entries))
  })

  it('refuses a layout without the AMF columns', () => {
    expect(parseError(() => parseAmfCryptoRegisters('"nom";"statut"\n"X";"Agréé"\n'))).toBe(
      'missing_columns'
    )
  })
})
