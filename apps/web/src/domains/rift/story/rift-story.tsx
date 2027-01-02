// oxlint-disable-next-line import/no-unassigned-import -- font faces only, loaded with this page
import '@fontsource-variable/anybody/wdth.css'
// oxlint-disable-next-line import/no-unassigned-import -- font faces only, loaded with this page
import '@fontsource-variable/instrument-sans/wdth.css'
import type { RiftStoryDto } from '@finance-os/rift/story-contract'
import { css } from '@finance-os/styled-system/css'
import { type ReactNode, useMemo, useRef } from 'react'
import type { StoryEngineFactory } from '@/domains/shared/story/engine'
import { StorySection, StoryStage } from '@/domains/shared/story/story-stage'
import { adviceCards, adviceTitle } from './content/advice'
import { championPage } from './content/champion'
import { coverOrigin, coverSentence } from './content/cover'
import { CHAMPIONS } from './kit'
import { AdviceScene } from './scenes/advice-scene'
import { BoardScene } from './scenes/board-scene'
import { ChampionScene } from './scenes/champion-scene'
import { CoverScene } from './scenes/cover-scene'
import { LastHitScene } from './scenes/last-hit-scene'
import { MapScene } from './scenes/map-scene'
import { useStaticStage } from './static-stage'
import { type PageId, RIFT_DIRECTOR, RIFT_SCENES } from './story-scenes'
import { createRiftStoryStore, type RiftStoryStore } from './story-state'

const stage = css({
  '--gutter': { base: '1rem', lg: '2rem' },
  bg: '#f5f4ef',
  color: '#0b0a0c',
  fontFamily: '"Instrument Sans Variable", system-ui, sans-serif',
  fontWeight: '500',
  fontSize: '16px',
  lineHeight: '1.42',
  touchAction: 'pan-y',
  '&[data-mode=staged]': { userSelect: 'none', WebkitTouchCallout: 'none' },
})
const backdrop = css({
  position: 'absolute',
  inset: '0',
  opacity: '0',
  transitionProperty: 'opacity',
  transitionDuration: 'signature',
  transitionTimingFunction: 'outQuart',
  '[data-ready=true] > &': { opacity: '1' },
  '[data-mode=static] > &': { display: 'none' },
})
/** Words fade in with the page, and are cut at once when it turns. */
const section = css({
  '&[data-live]': {
    transitionProperty: 'opacity',
    transitionDuration: 'enter',
    transitionTimingFunction: 'outQuart',
  },
})
const cursor = css({
  position: 'absolute',
  zIndex: '20',
  left: '0',
  top: '0',
  px: '13px',
  py: '9px',
  bg: '#0b0a0c',
  color: '#fff',
  fontSize: '14px',
  lineHeight: '1.42',
  fontWeight: '700',
  whiteSpace: 'nowrap',
  pointerEvents: 'none',
  opacity: '0',
  transitionProperty: 'opacity',
  transitionDuration: 'fast',
  transitionTimingFunction: 'outQuart',
  clipPath: 'polygon(0 0, 100% 0, 100% 60%, calc(100% - 9px) 100%, 0 100%)',
  '&[data-visible]': { opacity: '1' },
  '[data-mode=static] &': { display: 'none' },
})

const renderScene = (page: PageId, story: RiftStoryDto, store: RiftStoryStore): ReactNode => {
  switch (page) {
    case 'cover':
      return (
        <CoverScene
          store={store}
          sentence={coverSentence(story)}
          source={coverOrigin(story)}
          provenance={story.provenance}
        />
      )
    case 'board':
      return <BoardScene story={story} store={store} />
    case 'map':
      return <MapScene story={story} store={store} />
    case 'lastHit':
      return <LastHitScene store={store} csPerMin={story.record?.csPerMin ?? null} />
    case 'advice':
      return (
        <AdviceScene
          heading={adviceTitle(story)}
          cards={adviceCards(story)}
          notice={story.notice}
        />
      )
    default: {
      const champion = CHAMPIONS.find(({ key }) => key === page)
      return champion ? (
        <ChampionScene champion={champion} page={championPage(story, champion)} store={store} />
      ) : null
    }
  }
}

/** Immersive Rift page « Splash éditorial ». */
export function RiftStory({ story }: { readonly story: RiftStoryDto }) {
  const cursorRef = useRef<HTMLDivElement>(null)
  // Both must keep their identity: a new factory restarts the story.
  const { store, createEngine } = useMemo(() => {
    const store = createRiftStoryStore(story.record !== null)
    const createEngine: StoryEngineFactory = async host => {
      const { createRiftEngine } = await import('./engine/rift-engine')
      return createRiftEngine(host, { story, store })
    }
    return { store, createEngine }
  }, [story])
  useStaticStage(cursorRef, story, store)

  return (
    <StoryStage
      label="Rift, tes parties de League of Legends"
      scenes={RIFT_SCENES}
      createEngine={createEngine}
      director={RIFT_DIRECTOR}
      className={stage}
    >
      <div data-hook="backdrop" aria-hidden="true" className={backdrop} />
      {RIFT_SCENES.map((scene, index) => (
        <StorySection key={scene.id} scene={scene} first={index === 0} className={section}>
          {renderScene(scene.page, story, store)}
        </StorySection>
      ))}
      <div
        ref={cursorRef}
        data-hook="cursor"
        data-snapshot="skip"
        aria-hidden="true"
        className={cursor}
      />
    </StoryStage>
  )
}
