/**
 * Source independence: when do two sources stating the same claim count as two
 * corroborations? Two publisher domains are not enough. Wire copy syndicated to
 * many outlets, a lightly edited rewrite, a press release republished verbatim,
 * an article reporting what another outlet reported, and outlets of one media
 * group all repeat a single origin. Corroboration counts independence clusters,
 * never domains.
 *
 * A source is reduced, once at capture, to a fingerprint: its publisher, its
 * canonical URL, the origins its text names (wire datelines, press-release
 * distributors, attributions such as "according to Bloomberg", company
 * statements, SEC filings, links) and two MinHash signatures of its normalised
 * text (word 3-shingles for near-verbatim copies, the word set for light
 * edits; Broder, "On the resemblance and containment of documents", 1997).
 * Sources sharing an origin key, or whose texts or headlines are near
 * duplicates, fall into one cluster (union-find, so the result does not depend
 * on the order of capture).
 *
 * The rules are deliberately conservative: an over-merged cluster only delays a
 * promotion; an under-merged one manufactures corroboration. A news source
 * without a fingerprint, or an aggregator item whose origin cannot be resolved,
 * is never counted as independent.
 */

export const INDEPENDENCE_VERSION = 'independence-v1'

const PERMUTATIONS = 64
const SHINGLE_SIZE = 3

/** Thresholds of the near-duplicate rules (estimated Jaccard similarity of MinHash signatures). */
export const INDEPENDENCE_THRESHOLDS = {
  /** Word 3-shingles: the same text, possibly with a sentence added or removed. */
  shingleJaccard: 0.5,
  /** One text mostly contained in the other (an excerpt, a release with an added intro). */
  shingleContainment: 0.8,
  /** Content-word sets (stop words removed): a lightly edited or paraphrased copy. */
  wordJaccard: 0.5,
  /** Headlines: the same headline, give or take a word. */
  titleJaccard: 0.85,
  /** Below these sizes a signature is too small to compare. */
  minShingles: 8,
  minWords: 15,
  minTitleWords: 5,
} as const

export type SourceFingerprint = {
  readonly version: typeof INDEPENDENCE_VERSION
  /** `news` (secondary, may be syndicated) or `primary` (registry, filing, curated source). */
  readonly kind: 'news' | 'primary'
  /** Publisher or media group key; null for a press-release distributor or an aggregator. */
  readonly publisher: string | null
  /**
   * Where the content comes from: the canonical page's publisher, the wire of the dateline, the
   * named original source, `press-release`, else the publisher. Null when it cannot be resolved
   * (an aggregator item naming no origin). The episode's independence group is built from it.
   */
  readonly origin: string | null
  readonly canonicalUrl: string | null
  /** Origin keys: two sources sharing one are one cluster. */
  readonly keys: readonly string[]
  /** Human-readable detections (wire dateline, attribution, press release, ...). */
  readonly signals: readonly string[]
  /** An aggregator item whose origin could not be resolved: never counted as independent. */
  readonly unresolvedSyndication: boolean
  /** Normalised headline words. */
  readonly title: readonly string[]
  /** MinHash of the word 3-shingles of the body (stop words kept: verbatim copies). */
  readonly shingles: readonly number[]
  readonly shingleCount: number
  /** MinHash of the body's content words (stop words removed: edited copies). */
  readonly words: readonly number[]
  readonly wordCount: number
}

// ---------------------------------------------------------------------------
// Publishers
// ---------------------------------------------------------------------------

type Outlet = {
  readonly key: string
  readonly domains: readonly string[]
  /** Names as they appear in attributions ("according to …"), lower case. */
  readonly names: readonly string[]
  /** Republishes other outlets' copy: the item's own domain says nothing of its origin. */
  readonly aggregator?: boolean
  /** Distributes companies' press releases: the author is the issuer, not the domain. */
  readonly pressRelease?: boolean
}

/**
 * Outlets, wires, media groups (one key per group: WSJ, MarketWatch and Barron's are one
 * newsroom), aggregators and press-release distributors. Unknown domains are their own
 * publisher; unknown names in attributions are not detected (a documented limit).
 */
const OUTLETS: readonly Outlet[] = [
  { key: 'reuters', domains: ['reuters.com'], names: ['reuters', 'thomson reuters'] },
  {
    key: 'ap',
    domains: ['apnews.com', 'ap.org'],
    names: ['the associated press', 'associated press', 'ap'],
  },
  {
    key: 'afp',
    domains: ['afp.com'],
    names: ['afp', 'agence france-presse', 'agence france presse'],
  },
  {
    key: 'bloomberg',
    domains: ['bloomberg.com', 'bnnbloomberg.ca', 'bloombergquint.com'],
    names: ['bloomberg', 'bloomberg news'],
  },
  {
    key: 'dow-jones',
    domains: ['wsj.com', 'marketwatch.com', 'barrons.com', 'dowjones.com', 'fnlondon.com'],
    names: [
      'the wall street journal',
      'wall street journal',
      'wsj',
      'dow jones',
      'dow jones newswires',
      'marketwatch',
      'barron s',
      'barrons',
    ],
  },
  {
    key: 'ft-nikkei',
    domains: ['ft.com', 'nikkei.com'],
    names: ['the financial times', 'financial times', 'ft', 'nikkei', 'nikkei asia'],
  },
  { key: 'cnbc', domains: ['cnbc.com', 'nbcnews.com'], names: ['cnbc', 'nbc news'] },
  {
    key: 'nyt',
    domains: ['nytimes.com'],
    names: ['the new york times', 'new york times'],
  },
  { key: 'the-information', domains: ['theinformation.com'], names: ['the information'] },
  {
    key: 'axel-springer',
    domains: ['businessinsider.com', 'insider.com', 'politico.com', 'politico.eu'],
    names: ['business insider', 'politico'],
  },
  { key: 'les-echos', domains: ['lesechos.fr', 'leparisien.fr'], names: ['les echos'] },
  { key: 'le-figaro', domains: ['lefigaro.fr'], names: ['le figaro'] },
  { key: 'le-monde', domains: ['lemonde.fr', 'courrierinternational.com'], names: ['le monde'] },
  // Aggregators: their domain is never an origin.
  { key: 'yahoo', domains: ['yahoo.com'], names: [], aggregator: true },
  { key: 'msn', domains: ['msn.com'], names: [], aggregator: true },
  { key: 'google-news', domains: ['news.google.com'], names: [], aggregator: true },
  { key: 'investing', domains: ['investing.com'], names: [], aggregator: true },
  {
    key: 'marketscreener',
    domains: ['marketscreener.com', 'zonebourse.com'],
    names: [],
    aggregator: true,
  },
  { key: 'boursorama', domains: ['boursorama.com'], names: [], aggregator: true },
  { key: 'tradingview', domains: ['tradingview.com'], names: [], aggregator: true },
  { key: 'morningstar', domains: ['morningstar.com'], names: [], aggregator: true },
  // Press-release distributors: the issuer is the author.
  {
    key: 'pr:prnewswire',
    domains: ['prnewswire.com', 'prnewswire.co.uk', 'newswire.ca', 'cision.com'],
    names: ['pr newswire', 'prnewswire'],
    pressRelease: true,
  },
  {
    key: 'pr:businesswire',
    domains: ['businesswire.com'],
    names: ['business wire', 'businesswire'],
    pressRelease: true,
  },
  {
    key: 'pr:globenewswire',
    domains: ['globenewswire.com'],
    names: ['globe newswire', 'globenewswire'],
    pressRelease: true,
  },
  { key: 'pr:accesswire', domains: ['accesswire.com'], names: ['accesswire'], pressRelease: true },
  { key: 'pr:eqs', domains: ['eqs-news.com'], names: ['eqs news', 'eqs-news'], pressRelease: true },
]

const MULTI_LABEL_SUFFIXES = new Set([
  'co.uk',
  'org.uk',
  'ac.uk',
  'gov.uk',
  'com.au',
  'co.jp',
  'ne.jp',
  'or.jp',
  'com.br',
  'co.in',
  'com.cn',
  'com.hk',
  'com.sg',
  'co.nz',
  'co.za',
])

const bareHost = (host: string) =>
  host
    .trim()
    .toLowerCase()
    .replace(/\.$/, '')
    .replace(/^(?:www\d*|m|mobile|amp)\./, '')

/** Registrable domain of a host (`finance.yahoo.com` → `yahoo.com`). */
export const registrableDomain = (host: string) => {
  const labels = bareHost(host).split('.').filter(Boolean)
  if (labels.length <= 2) return labels.join('.')
  const lastTwo = labels.slice(-2).join('.')
  return MULTI_LABEL_SUFFIXES.has(lastTwo) ? labels.slice(-3).join('.') : lastTwo
}

const outletByDomain = new Map<string, Outlet>()
for (const outlet of OUTLETS)
  for (const domain of outlet.domains) outletByDomain.set(domain, outlet)

const outletOfHost = (host: string) =>
  outletByDomain.get(bareHost(host)) ?? outletByDomain.get(registrableDomain(host)) ?? null

const outletByName = new Map<string, Outlet>()
for (const outlet of OUTLETS) for (const name of outlet.names) outletByName.set(name, outlet)

// ---------------------------------------------------------------------------
// URLs
// ---------------------------------------------------------------------------

const TRACKING_PARAM =
  /^(?:utm_.*|mc_.*|pk_.*|hsa_.*|fbclid|gclid|dclid|msclkid|yclid|igshid|ocid|cmpid|cmp|ref|ref_src|refsrc|smid|guccounter|guce_referrer|guce_referrer_sig|soc_src|soc_trk|taid|ito|mod|rss|feed|feedtype|partner|traffic_source|outputtype|amp|xtor|at_medium|at_campaign|at_creation|at_platform|siteid|sr_share|tpcc|share)$/i

/**
 * Canonical form of an article URL: host without `www.`/`m.`/`amp.`, no scheme, fragment,
 * tracking parameters, AMP suffix, index page or trailing slash; remaining parameters sorted.
 */
export const canonicalUrl = (raw: string | null | undefined): string | null => {
  // scheme, authority (userinfo and port dropped), path, query; the fragment is ignored.
  const match = raw
    ?.trim()
    .match(/^https?:\/\/(?:[^@/?#]*@)?([^:/?#]+)(?::\d+)?([^?#]*)(?:\?([^#]*))?(?:#.*)?$/i)
  if (!match) return null
  const host = bareHost(match[1] ?? '')
  if (!/^[a-z0-9.-]+\.[a-z0-9-]+$/.test(host)) return null
  const path = (match[2] ?? '')
    .replace(/\/(?:index|default)\.(?:html?|php|aspx?)$/i, '')
    .replace(/\/amp(?:\.html)?$/i, '')
    .replace(/^\/amp(?=\/)/i, '')
    .replace(/\/+$/, '')
  const decode = (value: string) => {
    try {
      return decodeURIComponent(value.replace(/\+/g, ' '))
    } catch {
      return value
    }
  }
  const params = (match[3] ?? '')
    .split('&')
    .filter(Boolean)
    .map(pair => {
      const separator = pair.indexOf('=')
      return separator < 0
        ? [decode(pair), '']
        : [decode(pair.slice(0, separator)), decode(pair.slice(separator + 1))]
    })
    .filter(([name]) => !TRACKING_PARAM.test(name ?? ''))
    .sort(([left = ''], [right = '']) => (left < right ? -1 : left > right ? 1 : 0))
  const query =
    params.length === 0
      ? ''
      : `?${params.map(([name = '', value = '']) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`).join('&')}`
  return `${host}${path}${query}`
}

const hostOfCanonical = (canonical: string) => canonical.split(/[/?]/)[0] ?? canonical

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

/** Lower case, no accents, no URLs, punctuation as spaces: what near-duplicate rules compare. */
export const normaliseForFingerprint = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[’']/g, ' ')
    .replace(/[^a-z0-9%$€£.\s]/g, ' ')
    .replace(/(?<!\d)\.|\.(?!\d)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

const wordsOf = (text: string) => {
  const normalised = normaliseForFingerprint(text)
  return normalised.length === 0 ? [] : normalised.split(' ')
}

/** Function words (English, French): left out of the content-word signature. */
const STOP_WORDS = new Set(
  (
    'a an the and or of to in on at for by with from as is are was were be been has have had it its ' +
    'this that these those which who whom said says say will would could should may might can not no ' +
    'than then into over after before about up down out more most also but if so such their there ' +
    'they them he she his her we our you your i me my do does did per via ' +
    'le la les un une des du de d l et ou en au aux par pour sur dans avec est sont a ont qui que ' +
    'ce cette ces il elle ils elles se sa son ses leur leurs pas plus ne'
  ).split(' ')
)

/** Word k-shingles of a token list (the whole list when it is shorter than k). */
export const shinglesOf = (tokens: readonly string[], size = SHINGLE_SIZE) => {
  if (tokens.length === 0) return new Set<string>()
  if (tokens.length < size) return new Set([tokens.join(' ')])
  const result = new Set<string>()
  for (let index = 0; index + size <= tokens.length; index += 1) {
    result.add(tokens.slice(index, index + size).join(' '))
  }
  return result
}

const fmix32 = (value: number) => {
  let h = value >>> 0
  h ^= h >>> 16
  h = Math.imul(h, 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  h ^= h >>> 16
  return h >>> 0
}

const fnv1a = (text: string) => {
  let h = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) {
    h ^= text.charCodeAt(index)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

const SEEDS = Array.from({ length: PERMUTATIONS }, (_, index) =>
  fmix32(Math.imul(index + 1, 0x9e3779b1))
)

/**
 * MinHash signature of a set: for each of 64 hash functions (a 32-bit hash of the item, XORed
 * with a seed and passed through the MurmurHash3 finaliser, a bijection), the minimum over the
 * set. Equal positions estimate the Jaccard similarity (standard error ≈ 0.06 at J = 0.5).
 */
export const minhashOf = (items: Iterable<string>) => {
  const signature = Array.from({ length: PERMUTATIONS }, () => 0xffffffff)
  for (const item of items) {
    const base = fnv1a(item)
    for (let index = 0; index < PERMUTATIONS; index += 1) {
      const value = fmix32((base ^ (SEEDS[index] as number)) >>> 0)
      if (value < (signature[index] as number)) signature[index] = value
    }
  }
  return signature
}

export const estimateJaccard = (left: readonly number[], right: readonly number[]) => {
  const size = Math.min(left.length, right.length)
  if (size === 0) return 0
  let equal = 0
  for (let index = 0; index < size; index += 1) if (left[index] === right[index]) equal += 1
  return equal / size
}

const exactJaccard = (left: readonly string[], right: readonly string[]) => {
  const a = new Set(left)
  const b = new Set(right)
  if (a.size === 0 || b.size === 0) return 0
  let shared = 0
  for (const item of a) if (b.has(item)) shared += 1
  return shared / (a.size + b.size - shared)
}

// ---------------------------------------------------------------------------
// Origins named by the text
// ---------------------------------------------------------------------------

const outletAlternation = OUTLETS.flatMap(outlet => outlet.names)
  .filter(name => name.length > 2)
  .sort((left, right) => right.length - left.length)
  .map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+'))
  .join('|')

/** "according to Bloomberg", "as first reported by Reuters", "citing the FT", "told CNBC", … */
const ATTRIBUTION = new RegExp(
  `(?:according\\s+to(?:\\s+a\\s+report(?:\\s+(?:by|from|in))?)?|(?:as\\s+)?(?:first\\s+|earlier\\s+|previously\\s+)?reported\\s+(?:by|in|earlier\\s+by)|citing(?:\\s+a\\s+report\\s+(?:by|from|in))?|told|via|selon|rapporte\\s+par|d\\s+apres)\\s+(?:the\\s+|le\\s+|les\\s+)?(${outletAlternation}|ft|ap)\\b`,
  'g'
)

/** "<Outlet> reported" / "<Outlet> first reported" (subject of a reporting verb). */
const REPORTED_BY_SUBJECT = new RegExp(
  `\\b(${outletAlternation})\\s+(?:first\\s+|earlier\\s+|previously\\s+)?(?:reported|reports|revealed)\\b`,
  'g'
)

/** Wire datelines and credits, matched on the raw text (case and parentheses matter). */
const WIRE_MARKERS: ReadonlyArray<{ pattern: RegExp; outlet: string }> = [
  {
    pattern:
      /\(Reuters\)|\bReporting by\b[^.]{0,200};?\s*Editing by\b|©\s*\d{4}\s*Reuters|Thomson Reuters/i,
    outlet: 'reuters',
  },
  {
    pattern:
      /\((?:AP|The Associated Press)\)|Copyright\s+\d{4}\s+The Associated Press|\bThe Associated Press\b contributed/i,
    outlet: 'ap',
  },
  { pattern: /\(AFP\)|\bAFP\s*[-–—]|Agence France-Presse/i, outlet: 'afp' },
  { pattern: /\(Bloomberg\)|©\s*\d{4}\s*Bloomberg|\bBloomberg News\b/i, outlet: 'bloomberg' },
  { pattern: /\(Dow Jones\)|Dow Jones Newswires|\(MarketWatch\)/i, outlet: 'dow-jones' },
]

const PRESS_RELEASE_MARKERS: ReadonlyArray<{ pattern: RegExp; distributor: string }> = [
  { pattern: /\/\s*PRNewswire(?:-[A-Za-z]+)?\s*\/|\bPR Newswire\b/i, distributor: 'prnewswire' },
  {
    pattern: /\(\s*BUSINESS WIRE\s*\)|--\s*\(?BUSINESS WIRE\)?\s*--/i,
    distributor: 'businesswire',
  },
  { pattern: /\/\s*GLOBE NEWSWIRE\s*\/|\(GLOBE NEWSWIRE\)/i, distributor: 'globenewswire' },
  { pattern: /\/\s*ACCESSWIRE\s*\/|\(ACCESSWIRE\)/i, distributor: 'accesswire' },
  { pattern: /\bEQS-News:|\bEQS Newswire\b/i, distributor: 'eqs' },
  { pattern: /\/\s*CNW\s*\//, distributor: 'prnewswire' },
]

/** The text relays what the company itself said: not an independent observation. */
const ISSUER_STATEMENT =
  /\b(?:said|announced|confirmed|disclosed|stated)\s+(?:in|on|via)\s+(?:a|its|the)\s+(?:press\s+release|statement|news\s+release|communique|blog\s+post)|\baccording\s+to\s+(?:a|the|its)\s+(?:company\s+)?(?:press\s+release|statement|news\s+release)|\bin\s+a\s+(?:press\s+release|news\s+release)\b|\bcommunique\s+de\s+presse\b|\bselon\s+un\s+communique\b/

const SEC_FILING =
  /\b(?:filing|filed|report(?:ed)?|disclosed)\s+(?:\w+\s+){0,4}?with\s+the\s+(?:u\s*s\s+)?(?:securities\s+and\s+exchange\s+commission|sec)\b|\bsec\s+filing\b|\b(?:8|10)\s*[kq]\s+filing\b|\bform\s+(?:8|10)\s*[kq]\b|\bregulatory\s+filing\b/

const URL_IN_TEXT = /https?:\/\/[^\s)"'<>\]]+/g

/** Origins a text names, as cluster keys and readable signals. */
export const originsOf = (rawText: string) => {
  const keys = new Set<string>()
  const signals = new Set<string>()
  const wires: string[] = []
  for (const marker of WIRE_MARKERS) {
    if (marker.pattern.test(rawText)) {
      keys.add(`publisher:${marker.outlet}`)
      signals.add(`wire:${marker.outlet}`)
      wires.push(marker.outlet)
    }
  }
  let pressRelease = false
  for (const marker of PRESS_RELEASE_MARKERS) {
    if (marker.pattern.test(rawText)) {
      pressRelease = true
      signals.add(`press_release:${marker.distributor}`)
    }
  }
  const text = normaliseForFingerprint(rawText)
  for (const pattern of [ATTRIBUTION, REPORTED_BY_SUBJECT]) {
    for (const match of text.matchAll(pattern)) {
      const name = (match[1] ?? '').replace(/\s+/g, ' ')
      const outlet = outletByName.get(name)
      if (!outlet || outlet.aggregator || outlet.pressRelease) continue
      keys.add(`publisher:${outlet.key}`)
      signals.add(`cites:${outlet.key}`)
    }
  }
  if (pressRelease || ISSUER_STATEMENT.test(text)) {
    keys.add('issuer-statement')
    signals.add('issuer-statement')
  }
  if (SEC_FILING.test(text)) {
    keys.add('sec-filing')
    signals.add('cites:sec-filing')
  }
  for (const match of rawText.matchAll(URL_IN_TEXT)) {
    const canonical = canonicalUrl(match[0].replace(/[.,;:]+$/, ''))
    if (canonical) {
      keys.add(`url:${canonical}`)
      signals.add(`links:${hostOfCanonical(canonical)}`)
    }
  }
  return { keys: [...keys].sort(), signals: [...signals].sort(), pressRelease, wires }
}

// ---------------------------------------------------------------------------
// Fingerprints
// ---------------------------------------------------------------------------

export type NewsSourceInput = {
  readonly url: string | null
  /** `rel=canonical` of the page when known: a canonical on another domain is syndication. */
  readonly canonicalUrl: string | null
  readonly sourceDomain: string | null
  readonly sourceName: string
  readonly title: string
  /** Body text available (summary, snippet); the title is compared apart. */
  readonly body: string
}

/** Fingerprint of a news item, computed once at capture. */
export const newsFingerprint = (input: NewsSourceInput): SourceFingerprint => {
  const keys = new Set<string>()
  const signals = new Set<string>()
  const ownUrl = canonicalUrl(input.url)
  const canonical = canonicalUrl(input.canonicalUrl) ?? ownUrl
  const host = input.sourceDomain ?? (ownUrl ? hostOfCanonical(ownUrl) : null)
  const domain = host ? registrableDomain(host) : null
  const outlet = host ? outletOfHost(host) : null
  /** Where the copy comes from, most specific first (canonical page, wire, named source). */
  const origins: string[] = []

  let publisher: string | null = null
  if (outlet?.pressRelease) {
    signals.add(`press_release:${outlet.key.slice(3)}`)
    keys.add('issuer-statement')
  } else if (outlet?.aggregator) {
    signals.add(`aggregator:${outlet.key}`)
  } else if (domain) {
    publisher = outlet?.key ?? domain
    keys.add(`publisher:${publisher}`)
  }

  // A canonical URL on another publisher: the page is a syndicated copy of that one.
  if (canonical) {
    keys.add(`url:${canonical}`)
    const canonicalHost = hostOfCanonical(canonical)
    if (domain && registrableDomain(canonicalHost) !== domain) {
      const origin = outletOfHost(canonicalHost)
      if (!origin?.aggregator) {
        const key = origin?.key ?? registrableDomain(canonicalHost)
        keys.add(`publisher:${key}`)
        signals.add(`canonical:${registrableDomain(canonicalHost)}`)
        origins.push(key)
      }
    }
  }
  if (ownUrl) keys.add(`url:${ownUrl}`)

  const text = originsOf(`${input.title}\n${input.body}`)
  for (const key of text.keys) keys.add(key)
  for (const signal of text.signals) signals.add(signal)
  origins.push(...text.wires)

  // The source name of an aggregated item often names its original publisher.
  const named = outletByName.get(normaliseForFingerprint(input.sourceName))
  if (named && !named.aggregator && named.key !== outlet?.key) {
    keys.add(named.pressRelease ? 'issuer-statement' : `publisher:${named.key}`)
    signals.add(`source_name:${named.key}`)
    if (!named.pressRelease) origins.push(named.key)
  }

  const pressRelease = Boolean(outlet?.pressRelease) || text.pressRelease
  // An aggregator item is resolved by what its text cites (another outlet, an SEC filing).
  const cited =
    [...keys].find(key => key.startsWith('publisher:'))?.slice('publisher:'.length) ??
    (keys.has('sec-filing') ? 'sec-filing' : null)
  const origin = origins[0] ?? (pressRelease ? 'press-release' : null) ?? publisher ?? cited

  const bodyWords = wordsOf(input.body)
  const words = bodyWords.length > 0 ? bodyWords : wordsOf(input.title)
  const shingles = shinglesOf(words)
  const wordSet = new Set(words.filter(word => !STOP_WORDS.has(word)))
  return {
    version: INDEPENDENCE_VERSION,
    kind: 'news',
    publisher,
    origin,
    canonicalUrl: canonical,
    keys: [...keys].sort(),
    signals: [...signals].sort(),
    unresolvedSyndication: origin === null,
    title: wordsOf(input.title),
    shingles: minhashOf(shingles),
    shingleCount: shingles.size,
    words: minhashOf(wordSet),
    wordCount: wordSet.size,
  }
}

/**
 * Fingerprint of a primary source (a registry, an issuer file, an SEC filing): its declared
 * independence group is its origin. Every SEC filing also carries `sec-filing`, so a news item
 * that reports "a filing with the SEC" is not counted apart from the filing it relays.
 */
export const primaryFingerprint = (
  independenceGroup: string,
  options: { secFiling?: boolean } = {}
): SourceFingerprint => ({
  version: INDEPENDENCE_VERSION,
  kind: 'primary',
  publisher: independenceGroup,
  origin: independenceGroup,
  canonicalUrl: null,
  keys: [`group:${independenceGroup}`, ...(options.secFiling ? ['sec-filing'] : [])],
  signals: options.secFiling ? ['primary:sec-filing'] : ['primary'],
  unresolvedSyndication: false,
  title: [],
  shingles: [],
  shingleCount: 0,
  words: [],
  wordCount: 0,
})

/** A stored fingerprint, if it is one this version can read (anything else is unassessed). */
export const readFingerprint = (value: unknown): SourceFingerprint | null => {
  if (!value || typeof value !== 'object') return null
  const candidate = value as Partial<SourceFingerprint>
  if (
    candidate.version !== INDEPENDENCE_VERSION ||
    (candidate.kind !== 'news' && candidate.kind !== 'primary') ||
    !Array.isArray(candidate.keys) ||
    !Array.isArray(candidate.shingles) ||
    !Array.isArray(candidate.words) ||
    !Array.isArray(candidate.title)
  ) {
    return null
  }
  return candidate as SourceFingerprint
}

// ---------------------------------------------------------------------------
// Clusters
// ---------------------------------------------------------------------------

export type IndependenceSource = {
  /** The source (episode) id: two claims read in one episode are one source. */
  readonly id: string
  /** Its declared independence group (same group, same cluster). */
  readonly group: string
  /** Null for a source that cannot be assessed (a news episode captured without a fingerprint). */
  readonly fingerprint: SourceFingerprint | null
}

export type IndependenceLink = {
  readonly left: string
  readonly right: string
  readonly reason: string
}

export type IndependenceAssessment = {
  /** Independent clusters among the assessed sources. */
  readonly clusters: number
  /** Cluster id of every assessed source. */
  readonly clusterOf: ReadonlyMap<string, string>
  /** Sources left out: never counted as independent. */
  readonly excluded: ReadonlyArray<{ id: string; reason: 'unassessed' | 'unresolved_syndication' }>
  /** Why sources were merged (shared origin key or near-duplicate text). */
  readonly links: readonly IndependenceLink[]
}

/** Why two fingerprints are one story, if they are (near-duplicate text or headline). */
export const nearDuplicateReason = (
  left: SourceFingerprint,
  right: SourceFingerprint
): string | null => {
  const t = INDEPENDENCE_THRESHOLDS
  if (left.kind !== 'news' || right.kind !== 'news') return null
  if (left.shingleCount >= t.minShingles && right.shingleCount >= t.minShingles) {
    const jaccard = estimateJaccard(left.shingles, right.shingles)
    if (jaccard >= t.shingleJaccard) return `near_duplicate:shingles=${jaccard.toFixed(2)}`
    // |A ∩ B| = J (|A| + |B|) / (1 + J): containment of the smaller text in the larger.
    const intersection = (jaccard * (left.shingleCount + right.shingleCount)) / (1 + jaccard)
    const containment = intersection / Math.min(left.shingleCount, right.shingleCount)
    if (containment >= t.shingleContainment) return `excerpt:containment=${containment.toFixed(2)}`
  }
  if (left.wordCount >= t.minWords && right.wordCount >= t.minWords) {
    const jaccard = estimateJaccard(left.words, right.words)
    if (jaccard >= t.wordJaccard) return `light_edit:words=${jaccard.toFixed(2)}`
  }
  if (left.title.length >= t.minTitleWords && right.title.length >= t.minTitleWords) {
    const jaccard = exactJaccard(left.title, right.title)
    if (jaccard >= t.titleJaccard) return `same_headline:title=${jaccard.toFixed(2)}`
  }
  return null
}

/**
 * Independence clusters of the sources stating one claim. Sources sharing a declared group or an
 * origin key, or whose texts are near duplicates, are merged (transitively). Unassessed news
 * sources and unresolved aggregator items are excluded: they never add a cluster.
 */
export const assessIndependence = (
  sources: readonly IndependenceSource[]
): IndependenceAssessment => {
  const byId = new Map<string, IndependenceSource>()
  for (const source of sources) if (!byId.has(source.id)) byId.set(source.id, source)
  const excluded: Array<{ id: string; reason: 'unassessed' | 'unresolved_syndication' }> = []
  const assessed: Array<{ id: string; group: string; fingerprint: SourceFingerprint }> = []
  for (const source of [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    if (!source.fingerprint) excluded.push({ id: source.id, reason: 'unassessed' })
    else if (source.fingerprint.unresolvedSyndication)
      excluded.push({ id: source.id, reason: 'unresolved_syndication' })
    else assessed.push({ id: source.id, group: source.group, fingerprint: source.fingerprint })
  }

  const parent = new Map(assessed.map(source => [source.id, source.id]))
  const find = (id: string): string => {
    let root = id
    while (parent.get(root) !== root) root = parent.get(root) as string
    parent.set(id, root)
    return root
  }
  const links: IndependenceLink[] = []
  const union = (left: string, right: string, reason: string) => {
    const a = find(left)
    const b = find(right)
    links.push({ left, right, reason })
    if (a === b) return
    if (a < b) parent.set(b, a)
    else parent.set(a, b)
  }

  const firstWithKey = new Map<string, string>()
  for (const source of assessed) {
    for (const key of [`group:${source.group}`, ...source.fingerprint.keys]) {
      const first = firstWithKey.get(key)
      if (first === undefined) firstWithKey.set(key, source.id)
      else union(first, source.id, key)
    }
  }
  for (let i = 0; i < assessed.length; i += 1) {
    for (let j = i + 1; j < assessed.length; j += 1) {
      const left = assessed[i] as (typeof assessed)[number]
      const right = assessed[j] as (typeof assessed)[number]
      const reason = nearDuplicateReason(left.fingerprint, right.fingerprint)
      if (reason) union(left.id, right.id, reason)
    }
  }
  const clusterOf = new Map(assessed.map(source => [source.id, `cluster:${find(source.id)}`]))
  return {
    clusters: new Set(clusterOf.values()).size,
    clusterOf,
    excluded,
    links,
  }
}
