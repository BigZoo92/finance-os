import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { prefetchRift, riftQueries } from '@/domains/rift/api'
import { Cockpit } from '@/domains/rift/components/cockpit'
import { QueryView } from '@/domains/rift/components/primitives'

export const Route = createFileRoute('/_app/rift/')({
  staticData: { domain: 'rift' },
  loader: ({ context }) => prefetchRift(context.queryClient, riftQueries.overview()),
  component: UniversePage,
})

function UniversePage() {
  const overview = useQuery(riftQueries.overview())
  return (
    <QueryView query={overview} label="Univers">
      {data => <Cockpit overview={data} />}
    </QueryView>
  )
}
