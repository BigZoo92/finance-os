/**
 * Raw document routing for the worker normalizer. The Go collector stores Riot and
 * Data Dragon responses in `ingest_raw_document` with a `resource_key`; RIFT//OS
 * expects the prefixes below (agreed with the collector owner, contract §6).
 *
 *   riot:account:<puuid>              Account-V1 AccountDto
 *   riot:league:<puuid>               League-V4 entries by PUUID
 *   riot:mastery:<puuid>              Champion-Mastery-V4 list by PUUID
 *   riot:match:<matchId>              Match-V5 MatchDto
 *   riot:timeline:<matchId>           Match-V5 MatchTimelineDto
 *   ddragon:champion:<version>        Data Dragon champion.json
 *
 * Unknown keys fall back to shape detection, then to `unsupported`.
 */
export type RiftResourceKind =
  | 'account'
  | 'league'
  | 'mastery'
  | 'match'
  | 'timeline'
  | 'ddragon-champion'
  | 'unsupported'

export const classifyResource = (
  provider: string,
  resourceKey: string,
  payload: unknown
): RiftResourceKind => {
  const [, kind] = resourceKey.split(':')
  if (provider === 'ddragon') return kind === 'champion' ? 'ddragon-champion' : 'unsupported'
  if (provider !== 'riot') return 'unsupported'
  switch (kind) {
    case 'account':
      return 'account'
    case 'league':
      return 'league'
    case 'mastery':
      return 'mastery'
    case 'match':
      return 'match'
    case 'timeline':
      return 'timeline'
  }
  if (payload && typeof payload === 'object' && 'info' in payload) {
    const info = (payload as { info?: unknown }).info
    if (info && typeof info === 'object' && 'frames' in info) return 'timeline'
    if (info && typeof info === 'object' && 'participants' in info) return 'match'
  }
  return 'unsupported'
}
