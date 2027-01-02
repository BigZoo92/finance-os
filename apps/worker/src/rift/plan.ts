/**
 * Pure planning step of the RIFT//OS normalizer: one raw document in, a list of
 * idempotent writes out. Never throws: invalid payloads become an `issue` write
 * so the document is marked processed with a safe validation message.
 */
import type { RiftAccount, RiftMastery, RiftMatch, RiftRank, RiftTimeline } from '@finance-os/rift'
import {
  classifyResource,
  ddragonChampionListSchema,
  normalizeAccount,
  normalizeLeagueEntries,
  normalizeMasteries,
  normalizeMatch,
  normalizeTimeline,
} from '@finance-os/rift/riot'

export type RawDocument = {
  id: number
  provider: string
  resourceKey: string
  fetchedAt: string
  httpStatus: number
  payload: unknown
}

export type RiftWrite =
  | { kind: 'account'; account: RiftAccount }
  | { kind: 'ranks'; puuid: string; ranks: RiftRank[]; fetchedAt: string }
  | { kind: 'masteries'; puuid: string; masteries: RiftMastery[]; fetchedAt: string }
  | { kind: 'match'; match: RiftMatch }
  | { kind: 'timeline'; timeline: RiftTimeline }
  | {
      kind: 'ddragon-champions'
      version: string
      champions: { championId: number; key: string; name: string; tags: string[] }[]
    }
  | { kind: 'issue'; reason: RiftIssueReason; issues: string[] }

const keyTail = (resourceKey: string) => resourceKey.split(':').slice(2).join(':')

/**
 * Why a document produced no rows. `upstream_status`: the collector stored an error response
 * (its own run report covers it); `invalid_payload`: the payload no longer matches the schema;
 * `missing_key`: the resource key lacks its identifier; `unsupported`: no mapping exists.
 */
export type RiftIssueReason = 'upstream_status' | 'invalid_payload' | 'missing_key' | 'unsupported'

const issue = (issues: string[], reason: RiftIssueReason = 'invalid_payload'): RiftWrite[] => [
  { kind: 'issue', reason, issues },
]

export const planDocument = (document: RawDocument): RiftWrite[] => {
  if (document.httpStatus < 200 || document.httpStatus >= 300) {
    return issue([`http status ${document.httpStatus}: nothing to normalize`], 'upstream_status')
  }
  const kind = classifyResource(document.provider, document.resourceKey, document.payload)
  switch (kind) {
    case 'account': {
      const result = normalizeAccount(document.payload)
      return result.ok ? [{ kind: 'account', account: result.value }] : issue(result.issues)
    }
    case 'league': {
      const puuid = keyTail(document.resourceKey)
      if (!puuid) return issue(['resource key without puuid'], 'missing_key')
      const result = normalizeLeagueEntries(document.payload)
      return result.ok
        ? [{ kind: 'ranks', puuid, ranks: result.value, fetchedAt: document.fetchedAt }]
        : issue(result.issues)
    }
    case 'mastery': {
      const puuid = keyTail(document.resourceKey)
      if (!puuid) return issue(['resource key without puuid'], 'missing_key')
      const result = normalizeMasteries(document.payload)
      return result.ok
        ? [{ kind: 'masteries', puuid, masteries: result.value, fetchedAt: document.fetchedAt }]
        : issue(result.issues)
    }
    case 'match': {
      const result = normalizeMatch(document.payload)
      return result.ok ? [{ kind: 'match', match: result.value }] : issue(result.issues)
    }
    case 'timeline': {
      const result = normalizeTimeline(document.payload)
      return result.ok ? [{ kind: 'timeline', timeline: result.value }] : issue(result.issues)
    }
    case 'ddragon-champion': {
      const parsed = ddragonChampionListSchema.safeParse(document.payload)
      if (!parsed.success)
        return issue(
          parsed.error.issues.slice(0, 10).map(item => `${item.path.join('.')}: ${item.message}`)
        )
      return [
        {
          kind: 'ddragon-champions',
          version: parsed.data.version,
          champions: Object.values(parsed.data.data)
            .map(champion => ({
              championId: Number(champion.key),
              key: champion.id,
              name: champion.name,
              tags: champion.tags,
            }))
            .filter(champion => Number.isSafeInteger(champion.championId)),
        },
      ]
    }
    case 'unsupported':
      return issue(
        [`unsupported resource ${document.provider}:${document.resourceKey.split(':')[1] ?? ''}`],
        'unsupported'
      )
  }
}
