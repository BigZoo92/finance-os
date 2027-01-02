import { css } from '@finance-os/styled-system/css'
import { useQuery } from '@tanstack/react-query'
import { riftQueries, useRiftScope } from '../api'

const notice = css({ textStyle: 'xs', color: 'warning', justifySelf: 'start' })

/**
 * Owner-only: the API serves the labelled showcase when RIFT//OS storage fails and flags the
 * envelope `degraded`. The owner must not mistake the showcase for their own data. Visitors
 * never read the flag (the overview query is disabled outside the owner scope).
 */
export function RiftDegradedNotice() {
  const scope = useRiftScope()
  const overview = useQuery({ ...riftQueries.overview(scope), enabled: scope === 'owner' })
  if (scope !== 'owner' || overview.data?.degraded !== true) return null
  return (
    <p role="status" className={notice}>
      Stockage indisponible, vitrine affichée
    </p>
  )
}
