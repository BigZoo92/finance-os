import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { prefetchRift, riftQueries, useRiftScope } from '@/domains/rift/api'
import { Cockpit } from '@/domains/rift/components/cockpit'
import { QueryView } from '@/domains/rift/components/primitives'

export const Route = createFileRoute('/_app/rift/')({
  staticData: { domain: 'rift' },
  loader: ({ context }) =>
    prefetchRift(context.queryClient, scope => [riftQueries.overview(scope)]),
  component: UniversePage,
})

function UniversePage() {
  const scope = useRiftScope()
  const overview = useQuery(riftQueries.overview(scope))
  return (
    <QueryView query={overview} label="Univers">
      {data => <Cockpit overview={data} />}
    </QueryView>
  )
}
