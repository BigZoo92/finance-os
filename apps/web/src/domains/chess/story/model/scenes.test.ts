import { describe, expect, it } from 'vitest'
import { emptyStory, fullStory, showcaseStory } from '../fixtures/story.fixture'
import { chessScenes, directorTuning } from './scenes'

const keys = (story: typeof fullStory) => chessScenes(story).map(({ key }) => key)

describe('chessScenes', () => {
  it('tells the ten scenes in order, the second one titled by the lowest rating', () => {
    const scenes = chessScenes(fullStory)
    expect(scenes.map(({ title }) => title)).toEqual([
      'Le roi',
      '880',
      'La nuit',
      'Le cadran',
      'Là où tombe le roi',
      'Les ouvertures',
      'Les fissures',
      'Le mat oublié',
      'La colonne',
      'Les conseils',
    ])
    expect(scenes.map(({ length }) => length)).toEqual([
      1, 1.3, 1.4, 1.4, 1.5, 1.4, 1.4, 1.2, 2.6, 1.1,
    ])
    expect(scenes.filter(({ closing }) => closing).map(({ key }) => key)).toEqual(['advice'])
  })

  it('keeps the missed mate scene when games were analysed without any', () => {
    expect(keys(showcaseStory)).toContain('missed')
  })

  it('drops what the figures cannot fill', () => {
    expect(keys(emptyStory)).toEqual(['king'])
    expect(chessScenes(emptyStory)[0]?.closing).toBe(true)
    expect(keys({ ...fullStory, fall: null, rating: null })).not.toContain('fall')
    expect(keys({ ...fullStory, rating: null })).not.toContain('column')
    expect(keys({ ...fullStory, longestSession: fullStory.longestSession.slice(1) })).not.toContain(
      'night'
    )
  })
})

describe('directorTuning', () => {
  it('stretches the arrival of the dial and of the board, wherever they stand', () => {
    expect(directorTuning(chessScenes(fullStory)).passageStretch).toEqual({ 2: 1.15, 3: 1.15 })
    const withoutFall = chessScenes({ ...fullStory, fall: null })
    expect(directorTuning(withoutFall).passageStretch).toEqual({ 1: 1.15, 2: 1.15 })
  })
})
