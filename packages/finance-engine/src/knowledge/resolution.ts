/**
 * Entity resolution: a mention (name and optional identifiers) is mapped to a
 * canonical entity, or proposed as a new one, or quarantined as ambiguous.
 * Strong identifiers (LEI, ISIN, CIK, FIGI) decide alone; names only match
 * when the best candidate is clearly ahead (Jaro–Winkler similarity on
 * normalised names with legal forms removed). An LLM may propose a mention,
 * never a merge.
 */

export type IdentifierScheme =
  | 'LEI'
  | 'ISIN'
  | 'CIK'
  | 'FIGI'
  | 'TICKER_MIC'
  | 'WIKIDATA'
  | 'ISO_COUNTRY'
  | 'ISO_CURRENCY'

export const STRONG_SCHEMES: readonly IdentifierScheme[] = [
  'LEI',
  'ISIN',
  'CIK',
  'FIGI',
  'ISO_COUNTRY',
  'ISO_CURRENCY',
]

export type EntityRecord = {
  readonly id: string
  readonly type: string
  readonly names: readonly string[]
  readonly identifiers: ReadonlyArray<{ scheme: IdentifierScheme; value: string }>
}

export type Mention = {
  readonly type: string
  readonly name: string
  readonly identifiers?: ReadonlyArray<{ scheme: IdentifierScheme; value: string }>
}

export type Resolution =
  | { kind: 'matched'; entityId: string; method: 'identifier' | 'name'; score: number }
  | { kind: 'new'; reason: string }
  | {
      kind: 'ambiguous'
      candidates: ReadonlyArray<{ entityId: string; score: number }>
      reason: string
    }
  | { kind: 'conflict'; candidates: readonly string[]; reason: string }

const LEGAL_FORMS = new Set([
  'SA',
  'SE',
  'SAS',
  'SCA',
  'AG',
  'KGAA',
  'PLC',
  'INC',
  'INCORPORATED',
  'CORP',
  'CORPORATION',
  'CO',
  'COMPANY',
  'LTD',
  'LIMITED',
  'NV',
  'BV',
  'SPA',
  'GMBH',
  'AB',
  'ASA',
  'OYJ',
  'LLC',
  'LP',
  'HOLDING',
  'HOLDINGS',
  'GROUP',
  'THE',
])

/** Upper case, accents and punctuation removed, legal forms dropped. */
export const normaliseName = (name: string) =>
  name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    // Dotted abbreviations (S.A., N.V.) collapse into their legal-form token.
    .replace(/\./g, '')
    .replace(/&/g, ' AND ')
    .replace(/[^A-Z0-9 ]+/g, ' ')
    .split(/\s+/)
    .filter(token => token.length > 0 && !LEGAL_FORMS.has(token))
    .join(' ')

/** Jaro–Winkler similarity (Winkler 1990), prefix scale 0.1 up to 4 characters. */
export const jaroWinkler = (left: string, right: string) => {
  if (left === right) return 1
  if (left.length === 0 || right.length === 0) return 0
  const window = Math.max(0, Math.floor(Math.max(left.length, right.length) / 2) - 1)
  const leftMatched = Array.from({ length: left.length }, () => false)
  const rightMatched = Array.from({ length: right.length }, () => false)
  let matches = 0
  for (let i = 0; i < left.length; i += 1) {
    const from = Math.max(0, i - window)
    const to = Math.min(right.length - 1, i + window)
    for (let j = from; j <= to; j += 1) {
      if (!rightMatched[j] && left[i] === right[j]) {
        leftMatched[i] = true
        rightMatched[j] = true
        matches += 1
        break
      }
    }
  }
  if (matches === 0) return 0
  let transpositions = 0
  let k = 0
  for (let i = 0; i < left.length; i += 1) {
    if (!leftMatched[i]) continue
    while (!rightMatched[k]) k += 1
    if (left[i] !== right[k]) transpositions += 1
    k += 1
  }
  const jaro =
    (matches / left.length + matches / right.length + (matches - transpositions / 2) / matches) / 3
  let prefix = 0
  while (
    prefix < 4 &&
    prefix < left.length &&
    prefix < right.length &&
    left[prefix] === right[prefix]
  )
    prefix += 1
  return jaro + prefix * 0.1 * (1 - jaro)
}

export type ResolutionThresholds = {
  /** Minimum similarity for a name match. */
  readonly match: number
  /** Below this, the mention is a new entity. */
  readonly candidate: number
  /** The best candidate must lead the second by this margin. */
  readonly margin: number
}

export const DEFAULT_RESOLUTION_THRESHOLDS: ResolutionThresholds = {
  match: 0.95,
  candidate: 0.85,
  margin: 0.03,
}

export const resolveMention = (
  mention: Mention,
  entities: readonly EntityRecord[],
  thresholds: ResolutionThresholds = DEFAULT_RESOLUTION_THRESHOLDS
): Resolution => {
  const sameType = entities.filter(entity => entity.type === mention.type)
  const strong = (mention.identifiers ?? []).filter(identifier =>
    STRONG_SCHEMES.includes(identifier.scheme)
  )
  if (strong.length > 0) {
    const hits = new Set<string>()
    for (const identifier of strong) {
      for (const entity of sameType) {
        if (
          entity.identifiers.some(
            own =>
              own.scheme === identifier.scheme &&
              own.value.toUpperCase() === identifier.value.toUpperCase()
          )
        ) {
          hits.add(entity.id)
        }
      }
    }
    if (hits.size === 1)
      return { kind: 'matched', entityId: [...hits][0] as string, method: 'identifier', score: 1 }
    if (hits.size > 1) {
      return {
        kind: 'conflict',
        candidates: [...hits].sort(),
        reason: 'strong identifiers point to different entities',
      }
    }
  }
  const target = normaliseName(mention.name)
  if (target.length === 0) return { kind: 'new', reason: 'empty normalised name' }
  // Short or truncated names inflate Jaro–Winkler through the prefix bonus: a
  // fuzzy match needs 6+ characters on both sides and similar lengths.
  const fuzzyAllowed = (other: string) =>
    Math.min(target.length, other.length) >= 6 &&
    Math.min(target.length, other.length) / Math.max(target.length, other.length) >= 0.85
  const scored = sameType
    .map(entity => {
      const normalised = entity.names.map(normaliseName)
      const exact = normalised.includes(target)
      const fuzzy = Math.max(0, ...normalised.map(name => jaroWinkler(target, name)))
      return {
        entityId: entity.id,
        score: exact ? 1 : fuzzy,
        exact,
        fuzzyAllowed: normalised.some(fuzzyAllowed),
      }
    })
    .filter(entry => entry.score >= thresholds.candidate)
    .sort((a, b) => b.score - a.score || (a.entityId < b.entityId ? -1 : 1))
  const [best, second] = scored
  if (!best) {
    return {
      kind: 'new',
      reason: strong.length > 0 ? 'unknown identifier, no similar name' : 'no similar name',
    }
  }
  const leads = !second || best.score - second.score >= thresholds.margin
  if (leads && (best.exact || (best.fuzzyAllowed && best.score >= thresholds.match))) {
    return { kind: 'matched', entityId: best.entityId, method: 'name', score: best.score }
  }
  return {
    kind: 'ambiguous',
    candidates: scored.slice(0, 5).map(entry => ({ entityId: entry.entityId, score: entry.score })),
    reason: 'no clearly leading candidate',
  }
}
