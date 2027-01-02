import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { prefetchRift, riftQueries, useRiftScope } from '@/domains/rift/api'
import { RiftStory } from '@/domains/rift/story/rift-story'
import { StoryStatus } from '@/domains/shared/story/story-status'

export const Route = createFileRoute('/_app/rift/')({
  staticData: { domain: 'rift', layout: 'immersive' },
  loader: ({ context }) => prefetchRift(context.queryClient, scope => [riftQueries.story(scope)]),
  component: RiftStoryPage,
})

function RiftStoryPage() {
  const scope = useRiftScope()
  const story = useQuery(riftQueries.story(scope))
  if (story.data) return <RiftStory story={story.data} />
  return <StoryStatus isError={story.isError} onRetry={() => story.refetch()} />
}
