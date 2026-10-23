import { describe, expect, it } from 'bun:test'
import { decidePromotion, type ClaimView, type ExtractorQuality } from './claims'
import {
  assessIndependence,
  canonicalUrl,
  estimateJaccard,
  minhashOf,
  newsFingerprint,
  originsOf,
  readFingerprint,
  registrableDomain,
  shinglesOf,
  type NewsSourceInput,
} from './independence'

/*
 * Every article below is SYNTHETIC: invented companies' news written for these tests, on
 * reserved `.example` domains or real outlet domains used only as publisher identities.
 */

const quality: ExtractorQuality[] = [
  { extractorVersion: 'x1', predicate: 'SUPPLIES', precision: 0.95, sampleSize: 60 },
]

const news = (
  id: string,
  input: Partial<NewsSourceInput> & Pick<NewsSourceInput, 'title' | 'body'>
) => {
  const fingerprint = newsFingerprint({
    url: null,
    canonicalUrl: null,
    sourceDomain: null,
    sourceName: '',
    ...input,
  })
  return { id, fingerprint }
}

const claimFrom = (
  source: ReturnType<typeof news>,
  overrides: Partial<ClaimView> = {}
): ClaimView => ({
  assertionKey: `claim:${source.id}`,
  version: 1,
  subject: 'LegalEntity:taiwan-widget',
  predicate: 'SUPPLIES',
  object: 'LegalEntity:cik:0000320193',
  value: null,
  validFrom: null,
  validTo: null,
  status: 'REPORTED_CLAIM',
  partition: 'research',
  method: 'llm_extraction',
  independenceGroup: `news:${source.fingerprint.origin ?? 'unresolved'}`,
  episodeId: source.id,
  sourceKind: 'news',
  independence: source.fingerprint,
  extractorVersion: 'x1',
  ...overrides,
})

const promote = (claims: readonly ClaimView[]) => {
  const [claim, ...corroborating] = claims
  return decidePromotion({
    claim: claim as ClaimView,
    corroborating,
    contradictions: [],
    authoritative: [],
    quality,
  })
}

// Two genuinely independent reports of the same supply relation (different reporting, words).
const INDEPENDENT_A = {
  title: 'Apple taps Taiwan Widget for next iPhone camera modules',
  body: "Taiwan Widget Corp has won a multi-year contract to build camera modules for Apple's next iPhone, three people familiar with the negotiations said. Production is expected to begin in the Hsinchu plant in the second quarter, and the order could make Apple the company's largest customer by revenue next year. Taiwan Widget shares rose 6% in Taipei trading.",
}
const INDEPENDENT_B = {
  title: "Widget maker's shares jump on supply-chain analysis",
  body: 'Investors bid up Taiwan Widget Corp after supply-chain analysts at a Hong Kong brokerage concluded from customs records and factory hiring that the firm now ships lens assemblies to Apple. The analysts estimate the business at roughly a fifth of sales in 2027 and pointed to a new cleanroom line added in Kaohsiung. The stock closed at a record high on Thursday.',
}

const WIRE_STORY = {
  title: 'Taiwan Widget to supply iPhone camera modules to Apple - sources',
  body: "TAIPEI, Oct 21 (Reuters) - Taiwan Widget Corp will supply camera modules for Apple's next iPhone under a multi-year contract, two sources with direct knowledge of the matter told Reuters on Tuesday. The deal would make Apple the Taiwanese firm's biggest customer. Taiwan Widget and Apple declined to comment. Reporting by Jane Doe; Editing by John Roe",
}

const PRESS_RELEASE =
  'Taiwan Widget Corp today announced a multi-year agreement to supply advanced camera modules to Apple Inc. for upcoming smartphone generations. Under the agreement, Taiwan Widget will expand capacity at its Hsinchu and Kaohsiung facilities and expects the program to contribute meaningfully to revenue beginning in fiscal 2027. "We are proud to deepen our long-standing collaboration," said the chief executive of Taiwan Widget. Forward-looking statements in this release involve risks and uncertainties.'

describe('canonical URLs and publishers', () => {
  it('drops scheme, www/amp/mobile hosts, tracking parameters, fragments and trailing slashes', () => {
    expect(
      canonicalUrl(
        'https://www.reuters.com/technology/widget-apple-2026-10-21/?utm_source=x&utm_medium=rss#top'
      )
    ).toBe('reuters.com/technology/widget-apple-2026-10-21')
    expect(canonicalUrl('http://m.example.com/news/story/amp?b=2&a=1&fbclid=zz')).toBe(
      'example.com/news/story?a=1&b=2'
    )
    expect(canonicalUrl('not a url')).toBeNull()
    expect(canonicalUrl('ftp://example.com/x')).toBeNull()
  })

  it('reduces hosts to their registrable domain', () => {
    expect(registrableDomain('finance.yahoo.com')).toBe('yahoo.com')
    expect(registrableDomain('www.bbc.co.uk')).toBe('bbc.co.uk')
    expect(registrableDomain('reuters.com')).toBe('reuters.com')
  })
})

describe('MinHash', () => {
  it('estimates the Jaccard similarity of word shingles within sampling error', () => {
    const left = shinglesOf(INDEPENDENT_A.body.toLowerCase().split(/\s+/))
    const edited = INDEPENDENT_A.body
      .replace('three people', 'several people')
      .replace('second quarter', 'spring')
      .toLowerCase()
      .split(/\s+/)
    const right = shinglesOf(edited)
    const shared = [...left].filter(item => right.has(item)).length
    const exact = shared / (left.size + right.size - shared)
    const estimate = estimateJaccard(minhashOf(left), minhashOf(right))
    expect(Math.abs(estimate - exact)).toBeLessThan(0.15)
    expect(estimateJaccard(minhashOf(left), minhashOf(left))).toBe(1)
  })
})

describe('origins named by a text', () => {
  it('detects wire datelines, attributions, company statements, SEC filings and links', () => {
    expect(originsOf(WIRE_STORY.body).signals).toContain('wire:reuters')
    expect(originsOf('The deal was first reported by Bloomberg on Monday.').keys).toContain(
      'publisher:bloomberg'
    )
    expect(
      originsOf('Shares fell, according to a report from The Wall Street Journal.').keys
    ).toContain('publisher:dow-jones')
    expect(originsOf('Apple said in a statement that it would not comment.').keys).toContain(
      'issuer-statement'
    )
    expect(
      originsOf(
        'The company disclosed the agreement in a filing with the U.S. Securities and Exchange Commission.'
      ).keys
    ).toContain('sec-filing')
    expect(originsOf('Details: https://www.example.com/story?utm_source=feed').keys).toContain(
      'url:example.com/story'
    )
    // Plain reporting names no origin.
    expect(originsOf(INDEPENDENT_A.body).keys).toEqual([])
  })
})

describe('source independence (security: corroboration must come from independent sources)', () => {
  it('still promotes a claim stated by two genuinely independent sources', () => {
    const a = news('ep-a', {
      ...INDEPENDENT_A,
      sourceDomain: 'techdaily.example',
      url: 'https://techdaily.example/a',
    })
    const b = news('ep-b', {
      ...INDEPENDENT_B,
      sourceDomain: 'asiamarkets.example',
      url: 'https://asiamarkets.example/b',
    })
    expect(
      assessIndependence([a, b].map(s => ({ id: s.id, group: s.id, fingerprint: s.fingerprint })))
        .clusters
    ).toBe(2)
    expect(promote([claimFrom(a), claimFrom(b)])).toMatchObject({ action: 'promote' })
  })

  it('does not promote a syndicated wire story carried by two domains', () => {
    const wire = news('ep-wire', {
      ...WIRE_STORY,
      sourceDomain: 'reuters.com',
      url: 'https://www.reuters.com/technology/widget-apple',
    })
    const copy = news('ep-copy', {
      ...WIRE_STORY,
      sourceDomain: 'usnews.com',
      url: 'https://www.usnews.com/news/technology/articles/widget-apple',
    })
    expect(copy.fingerprint.origin).toBe('reuters')
    expect(promote([claimFrom(wire), claimFrom(copy)])).toMatchObject({ action: 'keep' })
    // The dateline alone is enough, even when the copy's body is cut differently.
    const trimmed = news('ep-trim', {
      title: 'Apple supplier deal reported',
      body: 'TAIPEI (Reuters) - Taiwan Widget Corp will supply camera modules for the next iPhone.',
      sourceDomain: 'some-portal.example',
    })
    expect(promote([claimFrom(wire), claimFrom(trimmed)])).toMatchObject({ action: 'keep' })
  })

  it('does not count a syndicated copy whose canonical URL points to the original publisher', () => {
    const original = news('ep-orig', {
      ...INDEPENDENT_A,
      sourceDomain: 'techdaily.example',
      url: 'https://techdaily.example/a',
    })
    const syndicated = news('ep-synd', {
      title: 'Apple supplier wins iPhone module work',
      body: 'Taiwan Widget Corp won camera module orders for the next iPhone.',
      sourceDomain: 'finance.yahoo.com',
      url: 'https://finance.yahoo.com/news/apple-supplier-123.html',
      canonicalUrl: 'https://techdaily.example/a?utm_source=yahoo',
    })
    expect(syndicated.fingerprint.signals).toContain('canonical:techdaily.example')
    expect(promote([claimFrom(original), claimFrom(syndicated)])).toMatchObject({ action: 'keep' })
  })

  it('does not promote a lightly edited copy of an article', () => {
    const original = news('ep-orig', { ...INDEPENDENT_A, sourceDomain: 'techdaily.example' })
    const edited = news('ep-edit', {
      title: 'Taiwan Widget wins Apple iPhone camera module order',
      body: "Taiwan Widget Corp has secured a multi-year deal to make camera modules for Apple's upcoming iPhone, three people familiar with the talks said. Output is expected to start at the Hsinchu factory in the second quarter, and the order could make Apple the company's biggest customer by revenue next year. Shares of Taiwan Widget climbed 6% in Taipei trading.",
      sourceDomain: 'gadgetwire.example',
    })
    const assessment = assessIndependence(
      [original, edited].map(s => ({ id: s.id, group: s.id, fingerprint: s.fingerprint }))
    )
    expect(assessment.clusters).toBe(1)
    expect(assessment.links.map(link => link.reason.split(':')[0])).toEqual(
      expect.arrayContaining([expect.stringMatching(/near_duplicate|light_edit|excerpt/)])
    )
    expect(promote([claimFrom(original), claimFrom(edited)])).toMatchObject({ action: 'keep' })
  })

  it('does not promote a press release republished verbatim by another site', () => {
    const release = news('ep-pr', {
      title: 'Taiwan Widget Corp Announces Camera Module Agreement with Apple',
      body: `HSINCHU, Taiwan--(BUSINESS WIRE)--${PRESS_RELEASE}`,
      sourceDomain: 'businesswire.com',
    })
    const republished = news('ep-blog', {
      title: 'Taiwan Widget signs camera deal',
      // Verbatim, without the distributor dateline, after a one-line introduction.
      body: `Here is the announcement in full. ${PRESS_RELEASE}`,
      sourceDomain: 'finance-blog.example',
    })
    expect(release.fingerprint.keys).toContain('issuer-statement')
    // The copy names no origin: only its text ties it to the release.
    expect(republished.fingerprint.keys.some(key => key.startsWith('publisher:finance-blog'))).toBe(
      true
    )
    const pair = assessIndependence(
      [release, republished].map(s => ({ id: s.id, group: s.id, fingerprint: s.fingerprint }))
    )
    expect(pair.links.map(link => link.reason)).toEqual([
      expect.stringMatching(/^(near_duplicate|excerpt)/),
    ])
    expect(promote([claimFrom(release), claimFrom(republished)])).toMatchObject({ action: 'keep' })
    // The release plus genuinely independent reporting is two sources.
    const independent = news('ep-b', { ...INDEPENDENT_B, sourceDomain: 'asiamarkets.example' })
    expect(
      promote([claimFrom(release), claimFrom(republished), claimFrom(independent)])
    ).toMatchObject({
      action: 'promote',
    })
  })

  it('treats an article relaying another outlet, or the same media group, as one source', () => {
    const bloomberg = news('ep-bbg', { ...INDEPENDENT_A, sourceDomain: 'bloomberg.com' })
    const relay = news('ep-relay', {
      title: 'Report: Taiwan Widget lands Apple order',
      body: 'Taiwan Widget Corp will make camera modules for the next iPhone, according to Bloomberg, which cited unnamed people. The stock rallied in Taipei.',
      sourceDomain: 'techblog.example',
    })
    expect(promote([claimFrom(bloomberg), claimFrom(relay)])).toMatchObject({ action: 'keep' })
    const wsj = news('ep-wsj', { ...INDEPENDENT_A, sourceDomain: 'wsj.com' })
    const marketwatch = news('ep-mw', { ...INDEPENDENT_B, sourceDomain: 'marketwatch.com' })
    expect(promote([claimFrom(wsj), claimFrom(marketwatch)])).toMatchObject({ action: 'keep' })
  })

  it('never counts an unassessed news source or an aggregator item without an origin', () => {
    const a = news('ep-a', { ...INDEPENDENT_A, sourceDomain: 'techdaily.example' })
    const legacy = claimFrom(
      news('ep-legacy', { ...INDEPENDENT_B, sourceDomain: 'asiamarkets.example' }),
      {
        independence: null,
      }
    )
    expect(promote([claimFrom(a), legacy])).toMatchObject({ action: 'keep' })
    const aggregated = news('ep-agg', { ...INDEPENDENT_B, sourceDomain: 'msn.com' })
    expect(aggregated.fingerprint.unresolvedSyndication).toBe(true)
    expect(promote([claimFrom(a), claimFrom(aggregated)])).toMatchObject({ action: 'keep' })
    // Two claims read in one episode are one source.
    expect(promote([claimFrom(a), claimFrom(a, { assertionKey: 'claim:again' })])).toMatchObject({
      action: 'keep',
    })
  })

  it('reads back only fingerprints of its own version', () => {
    const a = news('ep-a', { ...INDEPENDENT_A, sourceDomain: 'techdaily.example' })
    expect(readFingerprint(JSON.parse(JSON.stringify(a.fingerprint)))).toEqual(a.fingerprint)
    expect(readFingerprint({ ...a.fingerprint, version: 'independence-v0' })).toBeNull()
    expect(readFingerprint(null)).toBeNull()
  })
})
