import { parseCsv } from './csv'

/**
 * Parsers for the official crypto-asset registers (docs/finance-os-intelligence
 * 02 RG-01 to RG-04, EX-09; 05 §10.8). Pure: text in, entries out. Layouts as
 * published on 2026-10-10:
 *
 * - ESMA interim MiCA register, `CASPS.csv` and `EMTWP.csv`
 *   (https://www.esma.europa.eu/sites/default/files/2024-12/), comma separated,
 *   UTF-8 with a BOM, fields quoted only when needed, dates `dd/mm/yyyy`; the
 *   CASPS header ends with a trailing comma. Withdrawn authorisations stay in
 *   the file with `ac_authorisationEndDate` set.
 * - AMF open-data export of PSAN/CASP authorisations (data.gouv.fr resource
 *   e03f8899-2499-4826-aaae-6842f520bdac), semicolon separated, every field
 *   quoted, UTF-8 with a BOM, ISO dates, one row per (entity, service). It
 *   holds both the white list (statut « Agréé ») and the struck-off entities
 *   (statut « Radié »), split here into two registers.
 *
 * A file whose header lacks a required column, or that yields no entry, is a
 * layout change or a broken download: the parser throws instead of returning
 * an empty register that would read as "every platform delisted".
 */

/** Register names, aligned with `reg_register_snapshot.register`. */
export type RegisterName =
  | 'esma_casp_interim'
  | 'esma_emt'
  | 'esma_art'
  | 'amf_psan_struck_off'
  | 'amf_casp_whitelist'

/**
 * - `authorized`: MiCA authorisation in force (CASP, or EMT issuer).
 * - `withdrawn`: ESMA record with an authorisation end date.
 * - `registered`: AMF legacy PSAN registration or PACTE licence, not a MiCA
 *   authorisation (the national regime ended on 2026-07-01, RG-01).
 * - `struck_off`: AMF « Radié ».
 * - `superseded_by_mica`: AMF « Radié » because a MiCA authorisation replaced
 *   the PSAN registration (not a negative signal).
 */
export type RegisterEntryStatus =
  | 'authorized'
  | 'withdrawn'
  | 'registered'
  | 'struck_off'
  | 'superseded_by_mica'

/** MiCA services, Art. 3(1)(16) points (a) to (j). */
export type CryptoServiceCode =
  | 'custody'
  | 'trading_platform'
  | 'exchange_for_funds'
  | 'exchange_for_crypto'
  | 'execution'
  | 'placing'
  | 'reception_transmission'
  | 'advice'
  | 'portfolio_management'
  | 'transfer'

/** One parsed entry, shaped like the database `RegisterEntryInput`. */
export type RegisterEntryDraft = {
  entityName: string
  lei: string | null
  nationalId: string | null
  country: string | null
  status: RegisterEntryStatus
  services: CryptoServiceCode[] | null
  tokenName: string | null
  tokenSymbol: string | null
  raw: Record<string, unknown>
}

export type ParsedRegister = {
  register: RegisterName
  entries: RegisterEntryDraft[]
  /** Non-fatal anomalies (skipped row, unreadable date, conflicting LEIs), capped. */
  warnings: string[]
}

export type RegisterParseErrorCode = 'missing_columns' | 'empty_register' | 'unterminated_quote'

export class RegisterParseError extends Error {
  readonly code: RegisterParseErrorCode

  constructor(code: RegisterParseErrorCode, message: string) {
    super(message)
    this.name = 'RegisterParseError'
    this.code = code
  }
}

const MAX_WARNINGS = 50

const createWarnings = () => {
  const warnings: string[] = []
  return {
    warnings,
    add: (message: string) => {
      if (warnings.length < MAX_WARNINGS) warnings.push(message)
    },
  }
}

// ---------------------------------------------------------------------------
// Normalization
// ---------------------------------------------------------------------------

/** Lowercase ASCII words: accents folded, punctuation and apostrophes as spaces. */
export const foldText = (value: string) =>
  value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

/** Legal forms dropped from the end of a name, as folded word sequences. */
const LEGAL_FORMS: readonly (readonly string[])[] = [
  'sp z o o',
  's a s u',
  's a r l',
  's a s',
  's p a',
  's r l',
  's r o',
  'd o o',
  's a',
  's l',
  'b v',
  'n v',
  'a s',
  'sasu',
  'sas',
  'sarl',
  'eurl',
  'sca',
  'snc',
  'sa',
  'se',
  'gmbh',
  'ag',
  'kg',
  'ug',
  'ltd',
  'limited',
  'llc',
  'inc',
  'plc',
  'bv',
  'nv',
  'oy',
  'oyj',
  'ab',
  'asa',
  'aps',
  'ehf',
  'uab',
  'sia',
  'spa',
  'srl',
  'sro',
  'ood',
  'eood',
  'kft',
  'zrt',
  'doo',
]
  .map(form => form.split(' '))
  .sort((left, right) => right.length - left.length)

/**
 * Comparable entity name: accents, punctuation and trailing legal forms
 * removed (`Bitstamp Europe S.A.` → `bitstamp europe`, `Société Générale -
 * Forge` → `societe generale forge`). At least one word is always kept.
 */
export const normalizeEntityName = (name: string) => {
  const words = foldText(name).split(' ').filter(Boolean)
  let stripped = true
  while (stripped && words.length > 1) {
    stripped = false
    for (const form of LEGAL_FORMS) {
      const start = words.length - form.length
      if (start >= 1 && form.every((word, offset) => words[start + offset] === word)) {
        words.length = start
        stripped = true
        break
      }
    }
  }
  return words.join(' ')
}

/** LEI, AMF number, DTI: uppercase without whitespace; empty or `n/a` → null. */
export const normalizeIdentifier = (value: string | null | undefined) => {
  const compact = (value ?? '').replace(/\s+/g, '').toUpperCase()
  return compact === '' || /^N\/?A$/.test(compact) ? null : compact
}

/** `dd/mm/yyyy` (ESMA) or `yyyy-mm-dd` (AMF) to an ISO date; anything else → null. */
export const toIsoDate = (value: string | null | undefined): string | null => {
  const text = (value ?? '').trim()
  const european = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text)
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(text)
  const [year, month, day] = european
    ? [Number(european[3]), Number(european[2]), Number(european[1])]
    : iso
      ? [Number(iso[1]), Number(iso[2]), Number(iso[3])]
      : [Number.NaN, Number.NaN, Number.NaN]
  const date = new Date(Date.UTC(year, month - 1, day))
  if (
    Number.isNaN(date.getTime()) ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null
  }
  return date.toISOString().slice(0, 10)
}

const isNotApplicable = (value: string) => /^(n\/?a|-)?$/i.test(value.trim())

/** The AMF export names countries in French; ESMA uses ISO codes. */
const FRENCH_COUNTRY_CODES: Readonly<Record<string, string>> = {
  allemagne: 'DE',
  autriche: 'AT',
  belgique: 'BE',
  bulgarie: 'BG',
  chypre: 'CY',
  croatie: 'HR',
  danemark: 'DK',
  espagne: 'ES',
  estonie: 'EE',
  finlande: 'FI',
  france: 'FR',
  grece: 'GR',
  hongrie: 'HU',
  irlande: 'IE',
  islande: 'IS',
  italie: 'IT',
  lettonie: 'LV',
  liechtenstein: 'LI',
  lituanie: 'LT',
  luxembourg: 'LU',
  malte: 'MT',
  norvege: 'NO',
  'pays bas': 'NL',
  pologne: 'PL',
  portugal: 'PT',
  'republique tcheque': 'CZ',
  tchequie: 'CZ',
  roumanie: 'RO',
  slovaquie: 'SK',
  slovenie: 'SI',
  suede: 'SE',
  suisse: 'CH',
  'royaume uni': 'GB',
  'etats unis': 'US',
}

/** ISO 3166-1 alpha-2 code from an ISO code or a French country name. */
export const toCountryCode = (value: string) => {
  const text = value.trim()
  if (/^[A-Za-z]{2}$/.test(text)) return text.toUpperCase()
  return FRENCH_COUNTRY_CODES[foldText(text)] ?? null
}

const SERVICE_BY_LETTER: Readonly<Record<string, CryptoServiceCode>> = {
  a: 'custody',
  b: 'trading_platform',
  c: 'exchange_for_funds',
  d: 'exchange_for_crypto',
  e: 'execution',
  f: 'placing',
  g: 'reception_transmission',
  h: 'advice',
  i: 'portfolio_management',
  j: 'transfer',
}

const SERVICE_ORDER = Object.values(SERVICE_BY_LETTER)

/** Keyword fallback for unlettered ESMA labels and the AMF French labels (MiCA and PSAN). */
const SERVICE_KEYWORDS: ReadonlyArray<readonly [RegExp, CryptoServiceCode]> = [
  [/conservation|custody/, 'custody'],
  [/plate ?forme de negociation|trading platform/, 'trading_platform'],
  [/contre des fonds|contre monnaie|for funds/, 'exchange_for_funds'],
  [/contre d autres|for other/, 'exchange_for_crypto'],
  [/execution d ordres|execution of orders/, 'execution'],
  [/placement|placing/, 'placing'],
  [/reception et transmission|reception and transmission/, 'reception_transmission'],
  [/conseil|advice/, 'advice'],
  [/gestion de portefeuille|portfolio management/, 'portfolio_management'],
  [/transfert|transfer/, 'transfer'],
]

const toServiceCode = (label: string): CryptoServiceCode | null => {
  const letter = /^\s*([a-j])\s*[.)]/i.exec(label)?.[1]?.toLowerCase()
  if (letter) return SERVICE_BY_LETTER[letter] ?? null
  const folded = foldText(label)
  return SERVICE_KEYWORDS.find(([pattern]) => pattern.test(folded))?.[1] ?? null
}

const toServiceCodes = (labels: readonly string[], onUnknown: (label: string) => void) => {
  const codes = new Set<CryptoServiceCode>()
  for (const label of labels) {
    if (label.trim() === '') continue
    const code = toServiceCode(label)
    if (code) {
      codes.add(code)
    } else {
      onUnknown(label)
    }
  }
  return SERVICE_ORDER.filter(code => codes.has(code))
}

// ---------------------------------------------------------------------------
// EMT symbols
// ---------------------------------------------------------------------------

const FIAT_CODES = [
  'EUR',
  'USD',
  'GBP',
  'CHF',
  'SEK',
  'PLN',
  'RON',
  'NOK',
  'DKK',
  'CZK',
  'HUF',
  'JPY',
]
const FIAT_ANCHORED = new RegExp(`^(?=[A-Z0-9]*(?:${FIAT_CODES.join('|')}))[A-Z0-9]{3,8}$`)
const MAX_LABEL_WORDS = 6

const textField = (raw: Record<string, unknown>, key: string) => {
  const value = raw[key]
  return typeof value === 'string' ? value : ''
}

const words = (text: string) =>
  text
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter(Boolean)

/**
 * Token symbols an ESMA EMT record refers to. The file has no symbol column:
 * symbols appear in the white-paper URL path (`…/mica-usdc-whitepaper`) or in
 * a short label comment (`EURQ white paper`). Prose comments are ignored so a
 * sentence mentioning another token cannot authorise it.
 */
export const emtSymbolCandidates = (raw: Record<string, unknown>) => {
  const location = textField(raw, 'wp_url')
    .trim()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
  const slash = location.indexOf('/')
  const path = slash === -1 ? '' : location.slice(slash)
  const comment = textField(raw, 'wp_comments')
  const commentWords = comment.trim().split(/\s+/).filter(Boolean)
  const label = commentWords.length > 0 && commentWords.length <= MAX_LABEL_WORDS ? comment : ''
  return [...new Set([...words(label), ...words(path)])]
}

/** The most plausible symbol: the first fiat-anchored word that is not a bare currency code. */
const primaryEmtSymbol = (raw: Record<string, unknown>) =>
  emtSymbolCandidates(raw).find(word => FIAT_ANCHORED.test(word) && !FIAT_CODES.includes(word)) ??
  null

// ---------------------------------------------------------------------------
// CSV records
// ---------------------------------------------------------------------------

const readRecords = (
  text: string,
  delimiter: ',' | ';',
  required: readonly string[],
  label: string
) => {
  const { rows, unterminatedQuote } = parseCsv(text, delimiter)
  if (unterminatedQuote) {
    throw new RegisterParseError('unterminated_quote', `${label}: unterminated quoted field`)
  }
  const header = (rows[0] ?? []).map(name => name.trim())
  const missing = required.filter(column => !header.includes(column))
  if (missing.length > 0) {
    throw new RegisterParseError(
      'missing_columns',
      `${label}: missing columns ${missing.join(', ')}`
    )
  }
  return rows
    .slice(1)
    .map(cells =>
      Object.fromEntries(
        header.flatMap((name, index): Array<[string, string]> =>
          name === '' ? [] : [[name, (cells[index] ?? '').trim()]]
        )
      )
    )
}

const ensureEntries = (register: ParsedRegister, label: string) => {
  if (register.entries.length === 0) {
    throw new RegisterParseError('empty_register', `${label}: no entry`)
  }
  return register
}

const column = (record: Record<string, string>, name: string) => record[name] ?? ''

const pick = (record: Record<string, string>, names: readonly string[]) =>
  Object.fromEntries(names.map((name): [string, string] => [name, column(record, name)]))

/**
 * ESMA status: any end date ends the authorisation (`n/a` or blank does not).
 * An unreadable end date still counts as withdrawn, the conservative reading.
 */
const readEsmaStatus = (
  record: Record<string, string>,
  row: number,
  warn: (message: string) => void
): RegisterEntryStatus => {
  const value = column(record, 'ac_authorisationEndDate')
  if (isNotApplicable(value)) return 'authorized'
  if (!toIsoDate(value)) warn(`row ${row}: unreadable ac_authorisationEndDate "${value}"`)
  return 'withdrawn'
}

// ---------------------------------------------------------------------------
// ESMA interim MiCA register
// ---------------------------------------------------------------------------

const ESMA_CASP_COLUMNS = [
  'ae_competentAuthority',
  'ae_homeMemberState',
  'ae_lei_name',
  'ae_lei',
  'ae_commercial_name',
  'ac_authorisationNotificationDate',
  'ac_authorisationEndDate',
  'ac_serviceCode',
  'ac_serviceCode_cou',
] as const

/** `CASPS.csv`: one row per crypto-asset service provider, withdrawn ones included. */
export const parseEsmaCaspRegister = (text: string): ParsedRegister => {
  const records = readRecords(text, ',', ESMA_CASP_COLUMNS, 'ESMA CASPS')
  const { warnings, add } = createWarnings()
  const entries = records.flatMap((record, index): RegisterEntryDraft[] => {
    const row = index + 2
    const entityName = column(record, 'ae_lei_name') || column(record, 'ae_commercial_name')
    if (!entityName) {
      add(`row ${row}: no entity name`)
      return []
    }
    return [
      {
        entityName,
        lei: normalizeIdentifier(column(record, 'ae_lei')),
        nationalId: null,
        country: toCountryCode(column(record, 'ae_homeMemberState')),
        status: readEsmaStatus(record, row, add),
        services: toServiceCodes(column(record, 'ac_serviceCode').split('|'), label =>
          add(`row ${row}: unknown service "${label.trim()}"`)
        ),
        tokenName: null,
        tokenSymbol: null,
        raw: record,
      },
    ]
  })
  return ensureEntries({ register: 'esma_casp_interim', entries, warnings }, 'ESMA CASPS')
}

const ESMA_EMT_COLUMNS = [
  'ae_competentAuthority',
  'ae_homeMemberState',
  'ae_lei_name',
  'ae_lei',
  'ac_authorisationNotificationDate',
  'ac_authorisationEndDate',
  'ae_DTI_FFG',
  'wp_url',
  'wp_comments',
] as const

/**
 * `EMTWP.csv`: one row per e-money token white paper. The token symbol is
 * derived from the white paper (see {@link emtSymbolCandidates}); the file
 * carries no token name.
 */
export const parseEsmaEmtRegister = (text: string): ParsedRegister => {
  const records = readRecords(text, ',', ESMA_EMT_COLUMNS, 'ESMA EMTWP')
  const { warnings, add } = createWarnings()
  const entries = records.flatMap((record, index): RegisterEntryDraft[] => {
    const row = index + 2
    const entityName = column(record, 'ae_lei_name') || column(record, 'ae_commercial_name')
    if (!entityName) {
      add(`row ${row}: no issuer name`)
      return []
    }
    return [
      {
        entityName,
        lei: normalizeIdentifier(column(record, 'ae_lei')),
        nationalId: null,
        country: toCountryCode(column(record, 'ae_homeMemberState')),
        status: readEsmaStatus(record, row, add),
        services: null,
        tokenName: null,
        tokenSymbol: primaryEmtSymbol(record),
        raw: record,
      },
    ]
  })
  return ensureEntries({ register: 'esma_emt', entries, warnings }, 'ESMA EMTWP')
}

// ---------------------------------------------------------------------------
// AMF open-data export (white list and struck-off entities)
// ---------------------------------------------------------------------------

const AMF_COLUMNS = [
  'no_amf',
  'entite_nom',
  'pays_siege',
  'no_registre_national',
  'lei',
  'nature_autorisation',
  'date_debut_autorisation',
  'date_fin_autorisation',
  'motif_fin_autorisation',
  'statut',
  'libelle_activite',
] as const

/** Entity-level columns kept in `raw`; contact details and the export date are left out. */
const AMF_ENTITY_COLUMNS = [
  'no_amf',
  'entite_nom',
  'forme_juridique',
  'pays_siege',
  'site_internet',
  'no_registre_national',
  'nature_autorisation',
  'date_debut_autorisation',
  'date_fin_autorisation',
  'motif_fin_autorisation',
  'statut',
] as const

const AMF_ACTIVITY_COLUMNS = [
  'libelle_type_activite',
  'libelle_activite',
  'date_debut_activite',
  'date_fin_activite',
] as const

const classifyAmfStatus = (record: Record<string, string>): RegisterEntryStatus => {
  const statut = foldText(column(record, 'statut'))
  if (statut.startsWith('radi')) {
    const motif = foldText(column(record, 'motif_fin_autorisation'))
    return motif.startsWith('caducite pour cause') && motif.includes('mica')
      ? 'superseded_by_mica'
      : 'struck_off'
  }
  return statut.startsWith('agre') &&
    foldText(column(record, 'nature_autorisation')).includes('mica')
    ? 'authorized'
    : 'registered'
}

export type ParsedAmfRegisters = {
  /** Latest `date_de_publication` of the export, ISO date. */
  publishedOn: string | null
  whitelist: ParsedRegister
  struckOff: ParsedRegister
}

/**
 * AMF export: rows are grouped per authorisation (AMF number, entity, status,
 * nature, start date) with their services merged. « Radié » groups feed the
 * struck-off register, the others the white list. Passported CASPs carry
 * « N/A - Passeport » instead of an AMF number (national id left empty).
 */
export const parseAmfCryptoRegisters = (text: string): ParsedAmfRegisters => {
  const records = readRecords(text, ';', AMF_COLUMNS, 'AMF PSAN/CASP export')
  const whitelist = createWarnings()
  const struckOff = createWarnings()
  const groups = new Map<string, Array<Record<string, string>>>()
  let publishedOn: string | null = null

  for (const [index, record] of records.entries()) {
    const published = toIsoDate(column(record, 'date_de_publication'))
    if (published && (publishedOn === null || published > publishedOn)) publishedOn = published
    if (!column(record, 'entite_nom')) {
      whitelist.add(`row ${index + 2}: no entity name`)
      continue
    }
    const key = [
      column(record, 'no_amf'),
      normalizeEntityName(column(record, 'entite_nom')),
      foldText(column(record, 'statut')),
      foldText(column(record, 'nature_autorisation')),
      column(record, 'date_debut_autorisation'),
    ].join('|')
    const group = groups.get(key)
    if (group) {
      group.push(record)
    } else {
      groups.set(key, [record])
    }
  }

  const whitelistEntries: RegisterEntryDraft[] = []
  const struckOffEntries: RegisterEntryDraft[] = []
  for (const rows of groups.values()) {
    const [first] = rows
    if (!first) continue
    const status = classifyAmfStatus(first)
    const target =
      status === 'struck_off' || status === 'superseded_by_mica' ? struckOff : whitelist
    const entityName = column(first, 'entite_nom')
    const leis = [...new Set(rows.flatMap(row => normalizeIdentifier(column(row, 'lei')) ?? []))]
    if (leis.length > 1) target.add(`${entityName}: conflicting LEIs ${leis.join(', ')}`)
    const country = toCountryCode(column(first, 'pays_siege'))
    if (!country && column(first, 'pays_siege')) {
      target.add(`${entityName}: unknown country "${column(first, 'pays_siege')}"`)
    }
    // Sorted so a reordered export yields the same entry (and snapshot hash).
    const activities = rows
      .map(row => pick(row, AMF_ACTIVITY_COLUMNS))
      .sort((left, right) =>
        `${left.libelle_activite}|${left.date_debut_activite}`.localeCompare(
          `${right.libelle_activite}|${right.date_debut_activite}`
        )
      )
    const amfNumber = column(first, 'no_amf')
    const entry: RegisterEntryDraft = {
      entityName,
      lei: leis[0] ?? null,
      nationalId: /^N\/A\b/i.test(amfNumber) ? null : normalizeIdentifier(amfNumber),
      country,
      status,
      services: toServiceCodes(
        rows.map(row => column(row, 'libelle_activite')),
        label => target.add(`${entityName}: unknown service "${label}"`)
      ),
      tokenName: null,
      tokenSymbol: null,
      raw: { ...pick(first, AMF_ENTITY_COLUMNS), leis, activites: activities },
    }
    if (target === struckOff) {
      struckOffEntries.push(entry)
    } else {
      whitelistEntries.push(entry)
    }
  }

  return {
    publishedOn,
    whitelist: ensureEntries(
      { register: 'amf_casp_whitelist', entries: whitelistEntries, warnings: whitelist.warnings },
      'AMF white list'
    ),
    struckOff: ensureEntries(
      { register: 'amf_psan_struck_off', entries: struckOffEntries, warnings: struckOff.warnings },
      'AMF struck-off list'
    ),
  }
}
