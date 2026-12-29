import { expect, it } from 'vitest'
import { CHAMPIONS } from './kit'
import { championTone, toneAt } from './palette'
import { championScene, PAGE_TURNS, RIFT_DIRECTOR, RIFT_SCENES } from './story-scenes'

it('tells nine scenes, each turning its page in its own way', () => {
  expect(RIFT_SCENES.map(({ length }) => length)).toEqual([
    1.05, 1.3, 1.25, 1.25, 1.25, 1.25, 1.5, 1.25, 1.05,
  ])
  expect(RIFT_SCENES.map(({ turn }) => turn)).toEqual([...PAGE_TURNS, null])
  expect(new Set(RIFT_SCENES.map(({ id }) => id)).size).toBe(9)
})

it('opens each letter on the scene of its champion', () => {
  expect(CHAMPIONS.map(({ index }) => RIFT_SCENES[championScene(index)]?.title)).toEqual([
    'Jax',
    'Gwen',
    'Qiyana',
    'Twitch',
  ])
})

it('gives the ring and the smoke a longer passage', () => {
  expect(Object.keys(RIFT_DIRECTOR.passageStretch ?? {})).toEqual(['3', '5'])
})

it('keeps one color per signature champion and a quiet one for the others', () => {
  const colors = CHAMPIONS.map(({ id }) => championTone(id))
  expect(colors).toEqual([toneAt(0), toneAt(1), toneAt(2), toneAt(3)])
  expect(new Set(colors).size).toBe(4)
  expect(championTone(103)).toBe(championTone(86))
  expect(colors).not.toContain(championTone(103))
})
