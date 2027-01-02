import { RIFT_STORY_CHAMPION_IDS, type RiftStoryEventKind } from '@finance-os/rift/story-contract'
import type { CSSProperties } from 'react'

/** Colors of the story, local to its art direction (DESIGN.md: scene palettes stay in their domain). */
export const INK = '#0b0a0c'
export const PAPER = '#f5f4ef'
export const LILAC = '#c18cf6'
export const COBALT = '#4b5cff'
export const ORANGE = '#ff5a14'
export const CREAM = '#f6ebc4'
export const PINE = '#06382c'
export const CORAL = '#f7705c'
export const VENOM = '#b8f23e'

/** Color of a champion, its second color, and the ink readable on the first one. */
export interface Tone {
  readonly accent: string
  readonly second: string
  readonly ink: string
}

/** Jax, Gwen, Qiyana and Twitch, in the order of `RIFT_STORY_CHAMPION_IDS`. */
export const TONES = [
  { accent: ORANGE, second: '#ffb38a', ink: '#14060a' },
  { accent: '#8fe9f7', second: COBALT, ink: '#0a1430' },
  { accent: '#ffc21a', second: LILAC, ink: '#241300' },
  { accent: VENOM, second: '#6fae1c', ink: '#0d1a02' },
] as const satisfies readonly Tone[]

const NEUTRAL_TONE: Tone = { accent: '#dcd6ea', second: LILAC, ink: INK }

export const toneAt = (index: number): Tone => TONES[index] ?? NEUTRAL_TONE

/** Position of a champion among the four scenes, -1 for any other champion. */
export const signatureIndex = (championId: number) =>
  RIFT_STORY_CHAMPION_IDS.findIndex(id => id === championId)

/** The four signature champions keep their color everywhere, the others share a quiet one. */
export const championTone = (championId: number) => toneAt(signatureIndex(championId))

export const EVENT_COLORS: Record<RiftStoryEventKind, string> = {
  kill: '#c5e6d2',
  death: CORAL,
  assist: LILAC,
}

type ToneStyle = CSSProperties & Record<'--tone' | '--tone-second' | '--tone-ink', string>

export const toneStyle = (tone: Tone): ToneStyle => ({
  '--tone': tone.accent,
  '--tone-second': tone.second,
  '--tone-ink': tone.ink,
})
