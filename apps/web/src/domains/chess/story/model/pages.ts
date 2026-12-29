import type { ChessSceneKey } from './scenes'

/** Printed page of each scene: two inks, a halo, chisel strokes, and how the page arrives. */

/** Index of each page turn in the shader (`engine/shaders/page-turns.ts`). */
export const PAGE_TURNS = {
  pane: 0,
  topple: 1,
  hours: 2,
  knight: 3,
  veins: 4,
  crack: 5,
  queen: 6,
  flutes: 7,
  chisel: 8,
} as const
export type PageTurn = keyof typeof PAGE_TURNS

export interface Page {
  readonly ground: string
  readonly second: string
  /** Colour of the text, also used by the static page. */
  readonly ink: string
  /** Halo of the ground ink: centre x and y from the bottom left, inner and outer radius. */
  readonly halo: readonly [number, number, number, number]
  /** Strength and angle of the chisel strokes. */
  readonly strokes: number
  readonly angle: number
  /** The halo follows the pointer, like a sun. */
  readonly followsPointer?: boolean
  /** Printed on the photographed slab instead of the halftone. */
  readonly slab?: boolean
  /** Flat paper of the static page, where the ink stays legible everywhere. */
  readonly paper: string
  /** How this page takes the place of the one before, and where the movement starts. */
  readonly arrival: { readonly turn: PageTurn; readonly x: number; readonly y: number }
}

const INK = '#160a07'
const WHITE = '#ffffff'

export const PAGES: Readonly<Record<ChessSceneKey, Page>> = {
  king: {
    ground: '#5465f0',
    second: '#fb9cf0',
    paper: '#fb9cf0',
    ink: INK,
    halo: [0.64, 0.5, 0.12, 0.98],
    strokes: 1,
    angle: 0,
    arrival: { turn: 'pane', x: 0.5, y: 0.5 },
  },
  fall: {
    ground: '#e23a1c',
    second: '#a31f10',
    paper: '#e23a1c',
    ink: INK,
    halo: [0.3, 0.5, 0.75, 1.7],
    strokes: 0.5,
    angle: 0.62,
    arrival: { turn: 'pane', x: 0.55, y: 0.5 },
  },
  night: {
    ground: '#2233c4',
    second: '#fb9cf0',
    paper: '#2233c4',
    ink: WHITE,
    halo: [0.5, 1.1, 1.3, 1.85],
    strokes: 0.16,
    angle: 0.62,
    arrival: { turn: 'topple', x: 1, y: 0 },
  },
  dial: {
    ground: '#cdb4ff',
    second: '#fff1a8',
    paper: '#cdb4ff',
    ink: INK,
    halo: [0.5, 0.5, 0.95, 0],
    strokes: 0,
    angle: 0.3,
    followsPointer: true,
    arrival: { turn: 'hours', x: 0.68, y: 0.47 },
  },
  mates: {
    ground: '#141116',
    second: '#4a3bb0',
    paper: '#141116',
    ink: WHITE,
    halo: [0.38, 0.45, 0.42, 1.25],
    strokes: 0,
    angle: 0,
    arrival: { turn: 'knight', x: 0.5, y: 0.5 },
  },
  openings: {
    ground: '#eeebe8',
    second: '#eeebe8',
    paper: '#eeebe8',
    ink: INK,
    halo: [0.5, 0.5, 5, 6],
    strokes: 0,
    angle: 0,
    slab: true,
    arrival: { turn: 'veins', x: 0, y: 0.5 },
  },
  cracks: {
    ground: '#07543a',
    second: '#0c7a55',
    paper: '#07543a',
    ink: WHITE,
    halo: [0.5, 0.5, 0.45, 1.25],
    strokes: 0.4,
    angle: 0.62,
    arrival: { turn: 'crack', x: 0.5, y: 0.5 },
  },
  missed: {
    ground: '#fb9cf0',
    second: '#5465f0',
    paper: '#fb9cf0',
    ink: INK,
    halo: [0.5, 0.5, 0.72, 1.35],
    strokes: 0,
    angle: 0.4,
    arrival: { turn: 'queen', x: 0.5, y: 0.5 },
  },
  column: {
    ground: '#f5b80e',
    second: '#f0842a',
    paper: '#f5b80e',
    ink: INK,
    halo: [0.7, 0.5, 0.4, 1.3],
    strokes: 0.5,
    angle: 0.62,
    arrival: { turn: 'flutes', x: 0.5, y: 0.5 },
  },
  advice: {
    ground: '#5465f0',
    second: '#fb9cf0',
    paper: '#fb9cf0',
    ink: INK,
    halo: [0.5, 0.95, 0.25, 1.15],
    strokes: 1,
    angle: 0,
    arrival: { turn: 'chisel', x: 0.5, y: 0.5 },
  },
}
