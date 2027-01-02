import type { ChessStoryDto } from '@finance-os/chess/story-contract'
import { useStoryStore } from '@/domains/shared/story/store'
import type { StoryCalendar } from './model/format'
import type { ChessScene } from './model/scenes'
import type { ChessStoryState, ChessStoryStore } from './story-state'

/** What every section receives. */
export interface SectionProps {
  readonly scene: ChessScene
  readonly story: ChessStoryDto
  readonly calendar: StoryCalendar
  readonly store: ChessStoryStore
}

export const useStoryValue = <K extends keyof ChessStoryState>(
  store: ChessStoryStore,
  key: K
): ChessStoryState[K] => useStoryStore(store, state => state[key])
