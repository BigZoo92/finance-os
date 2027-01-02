import { css, cx } from '@finance-os/styled-system/css'
import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react'
import { readPrefersReducedMotion } from '@/lib/use-prefers-reduced-motion'
import { createDirector, type DirectorOptions } from './director'
import type {
  StoryEngine,
  StoryEngineFactory,
  StoryHost,
  StoryScene,
  StoryViewport,
} from './engine'
import { createFrameLoop } from './frame-loop'
import { createScrollGate } from './scroll-gate'
import { listenToScroll } from './scroll-input'
import { StoryChapters } from './story-chapters'

/**
 * `staged`: one sticky screen, the scroll picks the section and the engine draws behind it.
 * `static`: the same sections, one after the other, without canvas. Used without WebGL or
 * when the engine fails, so the figures and the text are never lost.
 */
type StoryMode = 'staged' | 'static'

/** Narrower than this ratio, scenes use their phone composition. */
const PORTRAIT_ASPECT = 0.8

const track = css({ position: 'relative', w: 'full' })
const stage = css({
  position: 'sticky',
  top: '0',
  h: '100svh',
  w: 'full',
  overflow: 'clip',
  // Clearance of the shell bars that float over the stage (desktop navbar, mobile rows).
  '--story-top': {
    base: 'calc(max(0.5rem, env(safe-area-inset-top)) + 4.25rem)',
    lg: '6.5rem',
  },
  '--story-bottom': { base: 'calc(env(safe-area-inset-bottom) + 5.75rem)', lg: '1.75rem' },
  '&[data-mode=static]': { position: 'static', h: 'auto', overflow: 'visible' },
})

const setLive = (section: HTMLElement | undefined, live: boolean) => {
  if (!section) return
  section.toggleAttribute('data-live', live)
  section.inert = !live
}

const mountStory = async (
  {
    trackNode,
    stageNode,
    scenes,
    createEngine,
    director: directorOptions,
  }: {
    readonly trackNode: HTMLElement
    readonly stageNode: HTMLElement
    readonly scenes: readonly StoryScene[]
    readonly createEngine: StoryEngineFactory
    readonly director: StoryDirectorTuning
  },
  onHeading: (scene: number) => void,
  signal: AbortSignal
) => {
  const sections = [...stageNode.querySelectorAll<HTMLElement>('[data-story-section]')]
  const reducedMotion = readPrefersReducedMotion()
  let engine: StoryEngine | null = null

  const director = createDirector({
    ...directorOptions,
    lengths: scenes.map(scene => scene.length),
    reducedMotion,
    hooks: {
      onEnter: scene => engine?.enter?.(scene),
      onDepart: passage => engine?.depart?.(passage),
      onHide: scene => setLive(sections[scene], false),
      onReveal: scene => setLive(sections[scene], true),
      onHeading,
    },
  })

  // Read once per layout, never per frame: only the scroll offset changes between two frames.
  let trackTop = 0
  let height = 1
  const scrollPosition = () => (window.scrollY - trackTop) / height
  const goTo = (scene: number, progress = 0) =>
    window.scrollTo({ top: trackTop + director.timeline.positionOf(scene, progress) * height })

  const host: StoryHost = {
    stage: stageNode,
    sections,
    director,
    reducedMotion,
    finePointer: window.matchMedia('(hover: hover) and (pointer: fine)').matches,
    goTo,
  }
  const created = await createEngine(host)
  if (signal.aborted) {
    created.dispose()
    return null
  }
  engine = created

  const measure = () => {
    const width = stageNode.clientWidth
    height = stageNode.clientHeight || 1
    trackTop = trackNode.getBoundingClientRect().top + window.scrollY
    const aspect = width / height
    const viewport: StoryViewport = {
      width,
      height,
      aspect,
      portrait: aspect < PORTRAIT_ASPECT,
    }
    created.resize(viewport)
  }
  const observer = new ResizeObserver(measure)
  observer.observe(stageNode)
  measure()

  for (const section of sections) setLive(section, false)
  director.settle(scrollPosition())

  const loop = createFrameLoop({
    onFrame(now, dt) {
      director.step(scrollPosition(), dt)
      created.frame({ now, dt })
    },
    onSlow(averageFrame) {
      const isLighter = created.lowerQuality?.(averageFrame) ?? false
      if (isLighter) measure()
      return isLighter
    },
  })
  loop.start()

  const gate = createScrollGate(director.timeline)
  const stopListening = listenToScroll({
    onBegin: gate.begin,
    onMove(pixels) {
      const position = scrollPosition()
      const next = gate.push({
        position,
        delta: pixels / height,
        now: performance.now() / 1000,
        turning: director.passage !== null,
      })
      if (next !== position) window.scrollTo({ top: trackTop + next * height })
    },
  })

  return {
    goTo,
    dispose() {
      stopListening()
      loop.stop()
      observer.disconnect()
      created.dispose()
      for (const section of sections) section.inert = false
    },
  }
}
type MountedStory = NonNullable<Awaited<ReturnType<typeof mountStory>>>

export type StoryDirectorTuning = Pick<
  DirectorOptions,
  'passageSeconds' | 'passageStretch' | 'revealAt'
>

const NO_TUNING: StoryDirectorTuning = {}

const useMountedStory = ({
  trackRef,
  stageRef,
  scenes,
  createEngine,
  director,
}: {
  readonly trackRef: RefObject<HTMLDivElement | null>
  readonly stageRef: RefObject<HTMLDivElement | null>
  readonly scenes: readonly StoryScene[]
  readonly createEngine: StoryEngineFactory
  readonly director: StoryDirectorTuning
}) => {
  const [mode, setMode] = useState<StoryMode>('staged')
  const [ready, setReady] = useState(false)
  const [heading, setHeading] = useState(0)
  const mounted = useRef<MountedStory | null>(null)

  useEffect(() => {
    const trackNode = trackRef.current
    const stageNode = stageRef.current
    if (!trackNode || !stageNode || mode === 'static') return
    const controller = new AbortController()
    mountStory(
      { trackNode, stageNode, scenes, createEngine, director },
      setHeading,
      controller.signal
    ).then(
      story => {
        mounted.current = story
        if (story) setReady(true)
      },
      // No WebGL, a lost chunk or a shader the GPU refuses: the page keeps its content.
      () => {
        if (!controller.signal.aborted) setMode('static')
      }
    )
    return () => {
      controller.abort()
      mounted.current?.dispose()
      mounted.current = null
      setReady(false)
    }
  }, [trackRef, stageRef, scenes, createEngine, director, mode])

  const goTo = (scene: number) => {
    if (mounted.current) mounted.current.goTo(scene, scene === 0 ? 0 : 0.3)
    else stageRef.current?.querySelectorAll('[data-story-section]')[scene]?.scrollIntoView()
  }
  return { mode, ready, heading, goTo }
}

/**
 * Full-bleed scroll story inside the shell. `scenes`, `createEngine` and `director` must be
 * stable references (module constants or memoised on the data): a new one restarts the story.
 * Children are the canvases, one `StorySection` per scene in order, and the overlays.
 */
export function StoryStage({
  label,
  scenes,
  createEngine,
  director = NO_TUNING,
  className,
  children,
}: {
  readonly label: string
  readonly scenes: readonly StoryScene[]
  readonly createEngine: StoryEngineFactory
  readonly director?: StoryDirectorTuning
  readonly className?: string
  readonly children: ReactNode
}) {
  const trackRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const { mode, ready, heading, goTo } = useMountedStory({
    trackRef,
    stageRef,
    scenes,
    createEngine,
    director,
  })
  const screens = scenes.reduce((sum, scene) => sum + scene.length, 0) + 1

  return (
    <section
      aria-label={label}
      ref={trackRef}
      className={track}
      style={mode === 'staged' ? { height: `${screens * 100}svh` } : undefined}
    >
      <div
        ref={stageRef}
        className={cx('group', stage, className)}
        data-mode={mode}
        data-ready={ready}
      >
        {children}
        <StoryChapters scenes={scenes} current={heading} onSelect={goTo} />
      </div>
    </section>
  )
}

const section = css({
  '[data-mode=staged] &': {
    position: 'absolute',
    inset: '0',
    visibility: 'hidden',
    opacity: '0',
    pointerEvents: 'none',
    '&[data-live]': { visibility: 'visible', opacity: '1' },
  },
  '[data-mode=static] &': { position: 'relative', minH: '100svh' },
})

/** One scene's content. The first one is live in the server markup, before the engine starts. */
export function StorySection({
  scene,
  first = false,
  className,
  children,
}: {
  readonly scene: StoryScene
  readonly first?: boolean
  readonly className?: string
  readonly children: ReactNode
}) {
  return (
    <section
      id={scene.id}
      aria-label={scene.title}
      data-story-section=""
      className={cx(section, className)}
      {...(first ? { 'data-live': '' } : {})}
    >
      {children}
    </section>
  )
}
