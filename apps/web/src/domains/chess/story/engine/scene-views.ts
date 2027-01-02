import type { ChessScene } from '../model/scenes'
import type { SceneContext, SceneView } from './scene-view'
import { createAdviceScene } from './scenes/advice-scene'
import { createColumnScene } from './scenes/column-scene'
import { createCracksScene } from './scenes/cracks-scene'
import { createDialScene } from './scenes/dial-scene'
import { createFallScene } from './scenes/fall-scene'
import { createKingScene } from './scenes/king-scene'
import { createMatesScene } from './scenes/mates-scene'
import { createNightScene } from './scenes/night-scene'

/** Marble of a scene, null for the printed ones: the openings and the forgotten mate. */
export const createSceneView = (
  { key }: ChessScene,
  context: SceneContext,
  options: { readonly crackPixels: Uint8Array; readonly strikeKing: () => void }
): SceneView | null => {
  const { story } = context
  switch (key) {
    case 'king':
      return createKingScene(context, options.strikeKing)
    case 'fall':
      return story.fall && createFallScene(context, story.fall.games, story.fall.low)
    case 'night':
      return createNightScene(context)
    case 'dial':
      return createDialScene(context)
    case 'mates':
      return createMatesScene(context)
    case 'cracks':
      return createCracksScene(context, options.crackPixels)
    case 'column':
      return story.rating && createColumnScene(context, story.rating.ratings)
    case 'advice':
      return createAdviceScene(context)
    case 'openings':
    case 'missed':
      return null
  }
}
