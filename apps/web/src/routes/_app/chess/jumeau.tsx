import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { chessQueries } from '@/domains/chess/api'
import { ChessFrame } from '@/domains/chess/frame'
import { TwinView } from '@/domains/chess/twin-view'
import { Section } from '@/domains/chess/use-section'
import { prefetchPanelQuery } from '@/features/route-prefetch'

/** C-13 Chess Twin: the study runs on every game (a held-out split ignores filters). */
export const Route = createFileRoute('/_app/chess/jumeau')({
  staticData: { domain: 'chess' },
  loader: ({ context }) => prefetchPanelQuery(context.queryClient, chessQueries.discoveries()),
  component: TwinPage,
})

function TwinPage() {
  const discoveries = useQuery(chessQueries.discoveries())
  return (
    <ChessFrame heading="Jumeau" provenance={discoveries.data?.provenance ?? null}>
      <Section options={chessQueries.discoveries()}>
        {data => <TwinView twin={data.twin} />}
      </Section>
    </ChessFrame>
  )
}
