// oxlint-disable-next-line import/no-unassigned-import -- the font faces are the side effect
import '@fontsource-variable/imbue/opsz.css'
// oxlint-disable-next-line import/no-unassigned-import -- the font faces are the side effect
import '@fontsource-variable/instrument-sans/wght.css'
import type { ChessStoryDto } from '@finance-os/chess/story-contract'
import { type ComponentType, useMemo } from 'react'
import type { StoryEngineFactory } from '@/domains/shared/story/engine'
import { StoryStage } from '@/domains/shared/story/story-stage'
import { storyCalendar } from './model/format'
import { type ChessSceneKey, chessScenes, directorTuning } from './model/scenes'
import { PointerOverlays } from './parts/overlays'
import { ReplayDrawer } from './parts/replay-drawer'
import { AdviceSection } from './sections/advice-section'
import { ColumnSection } from './sections/column-section'
import { CracksSection } from './sections/cracks-section'
import { DialSection } from './sections/dial-section'
import { FallSection } from './sections/fall-section'
import { KingSection } from './sections/king-section'
import { MatesSection } from './sections/mates-section'
import { MissedSection } from './sections/missed-section'
import { NightSection } from './sections/night-section'
import { OpeningsSection } from './sections/openings-section'
import { createChessStoryStore } from './story-state'
import { canvasFrame, storyRoot } from './styles'
import type { SectionProps } from './use-story'

const SECTIONS: Readonly<Record<ChessSceneKey, ComponentType<SectionProps>>> = {
  king: KingSection,
  fall: FallSection,
  night: NightSection,
  dial: DialSection,
  mates: MatesSection,
  openings: OpeningsSection,
  cracks: CracksSection,
  missed: MissedSection,
  column: ColumnSection,
  advice: AdviceSection,
}

/** Immersive chess page « Marbre »: the figures as sections, the marble in the engine. */
export function ChessStory({ story }: { readonly story: ChessStoryDto }) {
  const setup = useMemo(() => {
    const scenes = chessScenes(story)
    const store = createChessStoryStore(story)
    const createEngine: StoryEngineFactory = async host => {
      const { createMarbleEngine } = await import('./engine')
      return createMarbleEngine(host, { story, scenes, store })
    }
    return {
      scenes,
      store,
      createEngine,
      calendar: storyCalendar(story),
      director: directorTuning(scenes),
    }
  }, [story])
  const { scenes, store, calendar } = setup
  const shared = { story, calendar, store }

  return (
    <StoryStage
      label="Marbre, l’histoire de tes parties"
      scenes={scenes}
      createEngine={setup.createEngine}
      director={setup.director}
      className={storyRoot}
    >
      <div className={canvasFrame} data-marble="" aria-hidden="true" />
      {scenes.map(scene => {
        const Section = SECTIONS[scene.key]
        return <Section key={scene.id} scene={scene} {...shared} />
      })}
      <PointerOverlays {...shared} />
      <ReplayDrawer store={store} />
    </StoryStage>
  )
}
