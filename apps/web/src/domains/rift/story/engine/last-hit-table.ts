import type { StoryViewport } from '@/domains/shared/story/engine'
import {
  type LastHitEvent,
  type LastHitGame,
  type LastHitOutcome,
  newLastHitGame,
  playLastHit,
  weakestMinion,
} from '../last-hit-rules'
import type { RiftStoryStore } from '../story-state'
import {
  drawEffect,
  drawGame,
  drawParade,
  isEffectOver,
  type LaneEffect,
  type LaneGeometry,
  laneGeometry,
  minionPlace,
} from './minion-painter'

/**
 * The game on its canvas: rules, drawing, and the answers to the buttons of the page. It needs
 * no WebGL, so the static page plays the same game.
 */

const MAX_PIXEL_RATIO = 2
/** A strike reaches the closest minion within this many pixels. */
const STRIKE_REACH = { landscape: 86, portrait: 64 } as const
/** The hand aims at the body, above the feet the position stands for. */
const BODY_HEIGHT = 22
const WORD_HEIGHT = 150

const OUTCOME_WORDS: Record<LastHitOutcome, (gold: number) => string> = {
  earned: gold => `+${gold}`,
  early: () => 'trop tôt',
  missed: () => 'manqué',
}

export interface TableFrame {
  readonly dt: number
  readonly time: number
  readonly lean: number
}

export const createLastHitTable = (
  canvas: HTMLCanvasElement,
  store: RiftStoryStore,
  isStill: boolean
) => {
  const surface = canvas.getContext('2d')
  if (!surface) throw new Error('Canvas 2D is not available')
  let game: LastHitGame | null = null
  let effects: LaneEffect[] = []
  let geometry: LaneGeometry = { scale: 1, middle: 0, width: 1, height: 1 }
  let isPortrait = false
  let time = 0
  let pixelRatio = 1
  let playsAnswered = store.get().playRequests
  let strikesAnswered = store.get().strikeRequests
  /** Only a reader who plays without a pointer needs to see the target. */
  let showsTarget = false

  const announce = ({ outcome, minion, gold }: LastHitEvent) => {
    const { x, y } = minionPlace(minion, geometry)
    effects.push({
      x,
      y: y - (outcome === 'missed' ? WORD_HEIGHT / 2 : WORD_HEIGHT),
      word: OUTCOME_WORDS[outcome](gold),
      isGold: outcome === 'earned',
      startedAt: time,
    })
  }

  const accept = (next: LastHitGame) => {
    game = next
    next.events.forEach(announce)
    const { hits, seen, gold, isOver } = next
    store.set({ hits, seen, gold, game: isOver ? 'over' : 'playing' })
  }

  const strikeMinion = (id: number) => {
    if (game) accept(playLastHit(game, { type: 'strike', minion: id }))
  }

  const answerButtons = () => {
    const { playRequests, strikeRequests } = store.get()
    if (playRequests !== playsAnswered) {
      playsAnswered = playRequests
      showsTarget = false
      effects = []
      accept(newLastHitGame())
    }
    if (strikeRequests !== strikesAnswered) {
      strikesAnswered = strikeRequests
      showsTarget = true
      const target = game && weakestMinion(game)
      if (target) strikeMinion(target.id)
    }
  }

  return {
    resize(viewport: StoryViewport) {
      geometry = laneGeometry(viewport)
      isPortrait = viewport.portrait
      pixelRatio = Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO)
      canvas.width = Math.round(viewport.width * pixelRatio)
      canvas.height = Math.round(viewport.height * pixelRatio)
    },
    strike(x: number, y: number) {
      if (!game || game.isOver) return
      effects.push({ x, y, word: null, isGold: false, startedAt: time })
      let reach: number = isPortrait ? STRIKE_REACH.portrait : STRIKE_REACH.landscape
      let closest: number | null = null
      for (const minion of game.minions) {
        if (minion.fallen !== null) continue
        const place = minionPlace(minion, geometry)
        const distance = Math.hypot(place.x - x, place.y - BODY_HEIGHT - y)
        if (distance >= reach) continue
        reach = distance
        closest = minion.id
      }
      if (closest !== null) strikeMinion(closest)
    },
    /** Leaving the scene drops the game. */
    abandon() {
      game = null
      effects = []
      if (store.get().game === 'playing') store.set({ game: 'idle', hits: 0, seen: 0, gold: 0 })
    },
    frame({ dt, time: now, lean }: TableFrame) {
      time = now
      answerButtons()
      surface.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0)
      surface.clearRect(0, 0, geometry.width, geometry.height)
      if (game && !game.isOver) {
        accept(playLastHit(game, { type: 'tick', dt, random: Math.random }))
      }
      if (game && !game.isOver) {
        const target = showsTarget ? (weakestMinion(game)?.id ?? null) : null
        drawGame(surface, game, geometry, { time, target })
      } else {
        drawParade(surface, geometry, { time: isStill ? 0 : time, lean, portrait: isPortrait })
      }
      effects = effects.filter(effect => !isEffectOver(effect, time))
      for (const effect of effects) drawEffect(surface, effect, time)
    },
  }
}
export type LastHitTable = ReturnType<typeof createLastHitTable>
