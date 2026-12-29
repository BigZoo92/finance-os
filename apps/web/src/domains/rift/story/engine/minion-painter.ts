import { clamp } from '@/domains/shared/story/easing'
import type { StoryViewport } from '@/domains/shared/story/engine'
import {
  GAME_SECONDS,
  isReady,
  type LastHitGame,
  type Minion,
  type MinionKind,
  minionHealth,
  STRIKE_DAMAGE,
} from '../last-hit-rules'
import { COBALT, CORAL, CREAM, INK, LILAC, ORANGE, PINE, VENOM } from '../palette'
import { POSTER_FAMILY } from './poster-type'

/** Paper minions, their health bars and the words that fly over the lane. */

const TAU = Math.PI * 2
const FALL_RATE = 3.2
const WALK_BOB = 3

export interface LaneGeometry {
  readonly scale: number
  /** Middle of the lane, in pixels. */
  readonly middle: number
  readonly width: number
  readonly height: number
}

export const laneGeometry = ({ width, height, portrait }: StoryViewport): LaneGeometry => ({
  width,
  height,
  scale: portrait ? 0.95 : 1.75,
  middle: height * (portrait ? 0.5 : 0.64),
})

export const minionPlace = ({ x, lane }: Minion, geometry: LaneGeometry) => ({
  x: x * geometry.width,
  y: geometry.middle + lane * geometry.height,
})

interface MinionPose {
  readonly x: number
  readonly y: number
  readonly kind: MinionKind
  readonly step: number
  readonly shock: number
  readonly fallen: number | null
}

const drawBody = (context: CanvasRenderingContext2D, kind: MinionKind) => {
  context.fillStyle = PINE
  context.globalAlpha = 0.25
  context.beginPath()
  context.ellipse(0, 4, 24, 6, 0, 0, TAU)
  context.fill()
  context.globalAlpha = 1
  context.fillStyle = kind === 'caster' ? LILAC : COBALT
  context.beginPath()
  context.moveTo(-20, 0)
  context.quadraticCurveTo(-24, -34, 0, -40)
  context.quadraticCurveTo(24, -34, 20, 0)
  context.closePath()
  context.fill()
  context.fillStyle = INK
  context.beginPath()
  context.moveTo(-23, -22)
  context.quadraticCurveTo(0, -72, 23, -22)
  context.quadraticCurveTo(0, -34, -23, -22)
  context.fill()
  context.fillStyle = CREAM
  context.beginPath()
  context.arc(-7, -19, 3.6, 0, TAU)
  context.arc(7, -19, 3.6, 0, TAU)
  context.fill()
}

const drawWeapon = (context: CanvasRenderingContext2D, kind: MinionKind) => {
  context.fillStyle = ORANGE
  context.beginPath()
  if (kind === 'caster') {
    context.fillRect(20, -46, 4, 46)
    context.arc(22, -50, 8, 0, TAU)
  } else {
    context.moveTo(18, -30)
    context.lineTo(38, -44)
    context.lineTo(30, -20)
  }
  context.fill()
}

const drawMinion = (context: CanvasRenderingContext2D, pose: MinionPose, scale: number) => {
  const squash = 1 + Math.sin(pose.shock * 9) * pose.shock * 0.22
  const presence = pose.fallen === null ? 1 : Math.max(0, 1 - pose.fallen * FALL_RATE)
  context.save()
  context.translate(pose.x, pose.y + Math.sin(pose.step) * WALK_BOB)
  context.scale(scale * presence * (2 - squash), scale * presence * squash)
  drawBody(context, pose.kind)
  drawWeapon(context, pose.kind)
  context.restore()
}

const drawHealth = (
  context: CanvasRenderingContext2D,
  { x, y, kind }: MinionPose,
  health: number,
  isTarget: boolean,
  scale: number
) => {
  const full = minionHealth(kind)
  const width = 52 * scale
  const left = x - width / 2
  const top = y - 78 * scale
  context.fillStyle = INK
  context.fillRect(left - 3, top - 3, width + 6, 13)
  context.fillStyle = health <= STRIKE_DAMAGE ? VENOM : CORAL
  context.fillRect(left, top, width * clamp(health / full), 7)
  context.fillStyle = '#fff'
  context.fillRect(left + (width * STRIKE_DAMAGE) / full, top, 2, 7)
  if (!isTarget) return
  context.fillStyle = INK
  context.beginPath()
  context.moveTo(x - 9, top - 20)
  context.lineTo(x + 9, top - 20)
  context.lineTo(x, top - 7)
  context.fill()
}

const IDLE_COUNT = { landscape: 7, portrait: 4 } as const

/** A quiet parade while nobody plays. */
export const drawParade = (
  context: CanvasRenderingContext2D,
  geometry: LaneGeometry,
  {
    time,
    lean,
    portrait,
  }: { readonly time: number; readonly lean: number; readonly portrait: boolean }
) => {
  const count = portrait ? IDLE_COUNT.portrait : IDLE_COUNT.landscape
  for (let index = 0; index < count; index += 1) {
    const kind: MinionKind = index % 3 === 2 ? 'caster' : 'melee'
    const pose: MinionPose = {
      x: (((index + 0.5) / count + time * 0.01) % 1) * geometry.width,
      y: geometry.middle + (index % 2 === 1 ? 26 : -22) - Math.abs(lean) * 60 * (1 + (index % 3)),
      kind,
      step: index + time * 4,
      shock: 0,
      fallen: null,
    }
    drawMinion(context, pose, geometry.scale)
    drawHealth(context, pose, minionHealth(kind), false, geometry.scale)
  }
}

export const drawGame = (
  context: CanvasRenderingContext2D,
  game: LastHitGame,
  geometry: LaneGeometry,
  { time, target }: { readonly time: number; readonly target: number | null }
) => {
  const nearestLast = [...game.minions].sort((left, right) => left.lane - right.lane)
  for (const minion of nearestLast) {
    const pose: MinionPose = {
      ...minionPlace(minion, geometry),
      kind: minion.kind,
      step: minion.id + time * 6,
      shock: minion.shock,
      fallen: minion.fallen,
    }
    drawMinion(context, pose, geometry.scale)
    if (minion.fallen === null) {
      drawHealth(
        context,
        pose,
        minion.health,
        minion.id === target && isReady(minion),
        geometry.scale
      )
    }
  }
  context.fillStyle = INK
  context.fillRect(0, geometry.height - 8, geometry.width * (1 - game.elapsed / GAME_SECONDS), 8)
}

export interface LaneEffect {
  readonly x: number
  readonly y: number
  /** Null for the spokes of a strike. */
  readonly word: string | null
  readonly isGold: boolean
  readonly startedAt: number
}

const WORD_SECONDS = 1
const SPOKES_SECONDS = 0.32
const SPOKES = 8

export const isEffectOver = ({ word, startedAt }: LaneEffect, time: number) =>
  time - startedAt > (word === null ? SPOKES_SECONDS : WORD_SECONDS)

const drawSpokes = (context: CanvasRenderingContext2D, { x, y }: LaneEffect, age: number) => {
  const inner = 12 + age * 90
  context.strokeStyle = INK
  context.lineWidth = Math.max(0.1, 3 * (1 - age * 3))
  context.beginPath()
  for (let spoke = 0; spoke < SPOKES; spoke += 1) {
    const angle = (spoke / SPOKES) * TAU
    context.moveTo(x + Math.cos(angle) * inner, y + Math.sin(angle) * inner)
    context.lineTo(x + Math.cos(angle) * (inner + 12), y + Math.sin(angle) * (inner + 12))
  }
  context.stroke()
}

export const drawEffect = (context: CanvasRenderingContext2D, effect: LaneEffect, time: number) => {
  const age = time - effect.startedAt
  if (effect.word === null) {
    drawSpokes(context, effect, age)
    return
  }
  context.globalAlpha = clamp(1.2 - age * 1.3)
  context.fillStyle = effect.isGold ? '#a83200' : INK
  context.font = `900 ${effect.isGold ? 34 : 17}px ${POSTER_FAMILY}`
  context.textAlign = 'center'
  context.fillText(effect.word, effect.x, effect.y - age * 50)
  context.globalAlpha = 1
}
