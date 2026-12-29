import type { RiftStoryDto } from '@finance-os/rift/story-contract'
import { clamp } from '@/domains/shared/story/easing'
import { type GlobeRow, globeRows } from '../content/board'
import { toneAt } from '../palette'
import { LONG_AGO } from './page-state'
import { create2d, setPosterFont } from './poster-type'
import { findHook, type SceneMotionFactory } from './scene-motion'

/** The globe set in type: it turns with the scroll, the hand and every choice. */

const GLOBE = { width: 2048, height: 1024 } as const
/** Rows stay away from the poles, where letters would collapse. */
const POLE_MARGIN = 0.1
const TYPE_SIZE = 200
const MAX_TILT = 1.1
const REST_TILT = 0.12
const AMBIENT_SPIN = 0.14
/** The wave starts when the page has finished turning. */
const FIRST_PULSE_DELAY = 0.7
const CLICK_TRAVEL = 8

const printGlobe = (context: CanvasRenderingContext2D, rows: readonly GlobeRow[]) => {
  const { width, height } = GLOBE
  context.fillStyle = '#000'
  context.fillRect(0, 0, width, height)
  const rowHeight = (height * (1 - POLE_MARGIN * 2)) / rows.length
  rows.forEach(({ text, signature }, index) => {
    const y = height * POLE_MARGIN + index * rowHeight
    // Words are widened by what the sphere takes back at their latitude.
    const latitude = Math.cos((0.5 - (y + rowHeight / 2) / height) * Math.PI)
    const words = `${text} `.toUpperCase()
    context.save()
    context.beginPath()
    context.rect(0, y, width, rowHeight)
    context.clip()
    setPosterFont(context, index % 2 === 0 ? 125 : 50, TYPE_SIZE)
    const ink = context.measureText(words)
    const scaleY = (rowHeight * 0.84) / ink.actualBoundingBoxAscent
    const copies = Math.max(1, Math.round(width / ((ink.width * scaleY) / latitude)))
    context.fillStyle = `rgb(255, ${(signature + 1) * 50}, 0)`
    context.translate(0, y + rowHeight * 0.92)
    context.scale(width / copies / ink.width, scaleY)
    for (let copy = 0; copy < copies; copy += 1) context.fillText(words, copy * ink.width, 0)
    context.restore()
  })
}

export const createBoardMotion =
  (story: RiftStoryDto): SceneMotionFactory =>
  (context, section) => {
    const { host, page, pointer, store, renderer } = context
    const { canvas, context: ink } = create2d(GLOBE.width, GLOBE.height)
    const ticker = findHook(section, 'ticker')
    const tickerCopies = Number(ticker.dataset.copies)
    const spin = { x: 0, y: 0 }
    let shownPick: number | null | undefined
    let isOfficial: boolean | undefined
    let ticked = 0

    const pulse = (energy: number) => {
      spin.x += energy
      if (!host.reducedMotion) page.pulseAt = context.now
    }

    const showPick = () => {
      const { pick } = store.get()
      if (pick === shownPick) return
      const isFirst = shownPick === undefined
      shownPick = pick
      const official = pick !== null && !story.signature[pick]?.record
      if (official !== isOfficial) {
        isOfficial = official
        printGlobe(ink, globeRows(story, official))
        renderer.setTexture('uGlobe', canvas)
      }
      page.selectedRow = pick ?? -2
      page.boardAccent = toneAt(pick ?? 0).accent
      if (!isFirst) pulse(2.4)
    }

    const turnGlobe = (dt: number, velocity: number) => {
      const [longitude = 0, tilt = 0] = page.globeRotation
      const ambient = host.reducedMotion ? 0 : AMBIENT_SPIN + velocity * 0.28
      page.globeRotation[0] = longitude + (ambient + spin.x) * dt
      const tilted = clamp(tilt + spin.y * dt, -MAX_TILT, MAX_TILT)
      page.globeRotation[1] = tilted + (REST_TILT - tilted) * dt * 0.35
      const friction = Math.exp(-dt * 1.7)
      spin.x *= friction
      spin.y *= friction
    }

    showPick()

    return {
      enter() {
        page.pulseAt = host.reducedMotion ? LONG_AGO : context.now + FIRST_PULSE_DELAY
      },
      update({ dt, velocity }) {
        showPick()
        if (!pointer.drag) turnGlobe(dt, velocity)
        if (!host.reducedMotion) {
          ticked = (ticked + dt * (2 + Math.abs(velocity) * 5)) % (100 / tickerCopies)
          ticker.style.transform = `translateX(${(-ticked).toFixed(2)}%)`
        }
      },
      drag(dx, dy) {
        page.globeRotation[0] = (page.globeRotation[0] ?? 0) - dx * 0.0055
        page.globeRotation[1] = clamp(
          (page.globeRotation[1] ?? 0) + dy * 0.004,
          -MAX_TILT,
          MAX_TILT
        )
        spin.x = -dx * 0.33
        spin.y = dy * 0.2
      },
      release({ travel }) {
        if (travel < CLICK_TRAVEL) pulse(1.4)
      },
      step: direction => {
        spin.x += direction * 2
      },
      hint: () => 'Fais tourner le globe',
    }
  }
