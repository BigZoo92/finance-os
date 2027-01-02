import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { chessQueries } from '@/domains/chess/api'
import { ChessStory } from '@/domains/chess/story/chess-story'
import { StoryStatus } from '@/domains/shared/story/story-status'
import { prefetchPanelQuery } from '@/features/route-prefetch'

export const Route = createFileRoute('/_app/chess/')({
  staticData: { domain: 'chess', layout: 'immersive' },
  loader: ({ context }) => prefetchPanelQuery(context.queryClient, chessQueries.story()),
  component: ChessStoryPage,
})

function ChessStoryPage() {
  const story = useQuery(chessQueries.story())
  if (story.data) return <ChessStory story={story.data} />
  return <StoryStatus isError={story.isError} onRetry={() => story.refetch()} />
}
