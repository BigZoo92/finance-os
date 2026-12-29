import type { ChessStoryDto } from '@finance-os/chess/story-contract'
import { Scene } from 'three'
import type { StoryDirector } from '@/domains/shared/story/director'
import { clamp } from '@/domains/shared/story/easing'
import type { ChessScene, ChessSceneKey } from '../model/scenes'
import { type BigText, createBigType } from './big-type'
import { createWallType } from './wall-type'

/** The type of each scene: its place, its entrance from below and its lean with the gesture. */

const INK = '#160a07'
const REVEAL_SECONDS = 0.9
/** Degrees of slant and stretch for a full gesture. */
const SLANT = -2.2
const STRETCH = 0.07
const MARQUEE = 'MAT EN UN '
const MARQUEE_REPEATS = 4

const easeOut = (t: number) => 1 - (1 - t) ** 4

export const createMonument = (
  stageNode: HTMLElement,
  scenes: readonly ChessScene[],
  story: ChessStoryDto,
  reducedMotion: boolean
) => {
  const scene = new Scene()
  const type = createBigType(scene)
  const texts: Partial<Record<ChessSceneKey, BigText>> = {}
  const place = (
    key: ChessSceneKey,
    text: string,
    options: { readonly color?: string; readonly align?: 'center' } = {}
  ) => {
    const placeholder = stageNode.querySelector<HTMLElement>(`[data-monument="${key}"]`)
    if (placeholder) texts[key] = type.add({ placeholder, color: INK, text, ...options })
  }
  place('king', 'RO')
  place('fall', String(story.fall?.games[0]?.rating ?? story.fall?.low ?? ''), { align: 'center' })
  place('dial', '0\u00a0h')
  place('missed', MARQUEE.repeat(MARQUEE_REPEATS), { color: '#ffffff' })
  place('column', String(story.rating?.ratings[0] ?? ''))

  const adviceIndex = scenes.findIndex(({ key }) => key === 'advice')
  const wall = createWallType(
    scene,
    adviceIndex < 0 ? [] : story.advice.map(advice => advice.title)
  )
  /** Seconds since the text of each scene was revealed. */
  const ages = scenes.map(() => 0)
  let marquee = 0

  return {
    scene,
    texts,
    resize(width: number, height: number, pixelRatio: number) {
      type.resize(width, height, pixelRatio)
      wall.resize(type.viewport.value, pixelRatio)
    },
    enter(index: number) {
      ages[index] = 0
    },
    frame(director: StoryDirector, dt: number, aspect: number) {
      const { passage, lean, velocity } = director
      for (let index = 0; index < ages.length; index += 1) {
        const isShown = passage
          ? index === passage.from || (index === passage.to && passage.revealed)
          : index === director.scene
        if (isShown) ages[index] = (ages[index] ?? 0) + dt
      }
      const skew = Math.tan((lean * SLANT * Math.PI) / 180)
      const stretch = 1 + Math.min(1, Math.abs(lean)) * STRETCH
      for (const text of Object.values(texts)) {
        text.uniforms.uSkew.value = skew
        text.uniforms.uStretch.value = stretch
      }
      const { missed } = texts
      if (missed) {
        const direction = velocity < -0.3 ? -1 : 1
        const speed = reducedMotion ? 0 : (2.4 + Math.abs(velocity) * 5) / 25
        marquee = (marquee + dt * speed * direction + 1) % 1
        missed.uniforms.uShift.value = (-marquee * missed.box.z) / MARQUEE_REPEATS
        missed.uniforms.uStretch.value = 1
      }
      const reveal = reducedMotion ? 1 : clamp((ages[adviceIndex] ?? 0) / REVEAL_SECONDS)
      wall.frame(reducedMotion ? 0 : dt, reveal, velocity, lean, aspect)
    },
    /** Shows the type of one scene only. */
    select(index: number) {
      const key = scenes[index]?.key
      const reveal = reducedMotion ? 1 : easeOut(clamp((ages[index] ?? 0) / REVEAL_SECONDS))
      for (const [owner, text] of Object.entries(texts)) {
        text.mesh.visible = owner === key
        if (owner === key) text.uniforms.uReveal.value = reveal
      }
      wall.setVisible(key === 'advice')
    },
    dispose() {
      type.dispose()
      wall.dispose()
    },
  }
}
export type Monument = ReturnType<typeof createMonument>
