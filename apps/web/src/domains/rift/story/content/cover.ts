import type { RiftStoryDto } from '@finance-os/rift/story-contract'
import { capitalize, formatCount, formatPeriod, formatShare } from '../format'

const INVITE = 'Choisis une lettre.'

export const coverSentence = ({ record, provenance }: RiftStoryDto) => {
  if (!record) return `Quatre lettres, quatre champions. ${INVITE}`
  // Demonstration games have no real opponent.
  const opponents = provenance === 'showcase' ? '' : ' contre de vrais joueurs'
  return `${formatCount(record.games, 'partie')}, ${formatShare(record.wins, record.games)} de victoires${opponents}. ${INVITE}`
}

/** Where the figures come from: null when there is nothing to date. */
export const coverOrigin = ({ provenance, span }: RiftStoryDto) => {
  if (provenance === 'showcase') return 'Parties de démonstration'
  return span ? capitalize(`du ${formatPeriod(span.from, span.to)}`) : null
}
