import { clamp, follow } from '@/domains/shared/story/easing'
import { create2d, fillWithLetter, type TypeBox } from './poster-type'
import { findHook, type SceneMotionFactory } from './scene-motion'

/** RIFT, one letter per champion, each letter as wide as the attention it gets. */

const WORD = ['R', 'I', 'F', 'T'] as const
const MASK = { width: 1024, height: 640 } as const
const FRONT_WIDTH = 2.7
const STIFFNESS = 70
const DAMPING = 11
const SECONDS_PER_LETTER = 2.4
const PLATE_RATE = 5.6
/** Below this change the mask would print the same pixels again. */
const REDRAW_STEP = 0.001

export const createCoverMotion: SceneMotionFactory = (context, section) => {
  const { host, page, pointer, store, renderer } = context
  const box = findHook(section, 'letters')
  const letters = [...box.children].filter(child => child instanceof HTMLElement)
  const { canvas, context: ink } = create2d(MASK.width, MASK.height)
  const widths = WORD.map(() => 1)
  const speeds = WORD.map(() => 0)
  const printed = WORD.map(() => 0)
  let area: TypeBox = { x: 0, y: 0, width: context.viewport.width, height: 1 }
  let chosen: number | null = null

  const print = () => {
    const { width, height, portrait } = context.viewport
    const total = widths.reduce((sum, value) => sum + value, 0)
    const gap = portrait ? 0.012 : 0.006
    const top = (area.y / height) * MASK.height
    const letterHeight = (area.height / height) * MASK.height
    ink.fillStyle = '#000'
    ink.fillRect(0, 0, MASK.width, MASK.height)
    ink.fillStyle = '#fff'
    let left = area.x / width
    page.letterEdges[0] = left
    WORD.forEach((letter, index) => {
      const share = ((widths[index] ?? 1) / total) * (area.width / width)
      const shape = (share * width) / area.height
      // A wide I would become a slab: it keeps its natural proportions.
      const stretch = letter === 'I' ? 100 : clamp(shape * 170, 50, 150)
      fillWithLetter(ink, letter, stretch, {
        x: (left + gap) * MASK.width,
        y: top,
        width: (share - gap * 2) * MASK.width,
        height: letterHeight,
      })
      left += share
      page.letterEdges[index + 1] = left
      printed[index] = widths[index] ?? 1
      const zone = letters[index]
      if (zone) zone.style.flexGrow = (widths[index] ?? 1).toFixed(3)
    })
    renderer.setTexture('uLetters', canvas)
  }

  const controller = new AbortController()
  letters.forEach((letter, index) => {
    const choose = () => {
      chosen = index
    }
    const options = { signal: controller.signal }
    letter.addEventListener('focus', choose, options)
    letter.addEventListener(
      'pointerenter',
      event => {
        if (event.pointerType === 'mouse') choose()
      },
      options
    )
  })

  const spreadLetters = (front: number, dt: number) => {
    let isMoving = false
    widths.forEach((width, index) => {
      const goal = index === front ? FRONT_WIDTH : 1
      if (host.reducedMotion) {
        widths[index] = goal
      } else {
        const speed = speeds[index] ?? 0
        speeds[index] = speed + ((goal - width) * STIFFNESS - speed * DAMPING) * dt
        widths[index] = Math.max(0.35, width + (speeds[index] ?? 0) * dt)
      }
      if (Math.abs((widths[index] ?? 1) - (printed[index] ?? 0)) > REDRAW_STEP) isMoving = true
    })
    if (isMoving) print()
  }

  const movePlate = (front: number, dt: number) => {
    const { now } = context
    const left = page.letterEdges[front] ?? 0
    const right = page.letterEdges[front + 1] ?? 1
    const follows = pointer.state.isPresent && (!pointer.state.isOnControl || chosen !== null)
    const { width, height } = context.viewport
    const drift = host.reducedMotion ? 0 : 1
    const x = follows
      ? pointer.state.x / width
      : (left + right) / 2 + Math.sin(now * 0.9) * 0.03 * drift
    const y = follows
      ? 1 - pointer.state.y / height
      : page.letterMiddle - 0.02 + Math.cos(now * 0.7) * 0.05 * drift
    const share = host.reducedMotion ? 1 : follow(PLATE_RATE, dt)
    page.plate[0] = (page.plate[0] ?? 0.5) + (x - (page.plate[0] ?? 0.5)) * share
    page.plate[1] = (page.plate[1] ?? 0.5) + (y - (page.plate[1] ?? 0.5)) * share
  }

  return {
    resize() {
      const rect = box.getBoundingClientRect()
      const { height } = context.viewport
      const stageTop = host.stage.getBoundingClientRect().top
      area = {
        x: rect.left,
        y: rect.top - stageTop,
        width: rect.width,
        height: Math.max(1, rect.height),
      }
      page.letterMiddle = 1 - (area.y + area.height / 2) / height
      print()
    },
    enter() {
      chosen = null
    },
    update({ clock, dt }) {
      const automatic = host.reducedMotion
        ? 0
        : Math.floor(clock / SECONDS_PER_LETTER) % WORD.length
      const front = chosen ?? automatic
      store.set({ letter: front })
      spreadLetters(front, dt)
      movePlate(front, dt)
    },
    step(direction) {
      chosen = ((chosen ?? store.get().letter) + direction + WORD.length) % WORD.length
    },
    dispose: () => controller.abort(),
  }
}
