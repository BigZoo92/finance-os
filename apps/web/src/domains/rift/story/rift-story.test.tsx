import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { emptyStory, fullStory, showcaseStory } from './fixtures/story.fixture'
import { DATA_DRAGON_VERSION } from './kit'
import { RiftStory } from './rift-story'
import { RIFT_SCENES } from './story-scenes'

const stories = [
  ['full', fullStory],
  ['showcase', showcaseStory],
  ['empty', emptyStory],
] as const

/** The stage is a section too: the scenes carry their own mark. */
const sectionsOf = (markup: string) => markup.split(/<section[^>]* data-story-section/).slice(1)
const textOf = (markup: string) => markup.replaceAll(/<[^>]+>/g, '').replaceAll('\u00a0', ' ')

describe('RiftStory', () => {
  it.each(stories)('gives every scene of the %s story one heading, h1 first', (_, story) => {
    const sections = sectionsOf(renderToStaticMarkup(<RiftStory story={story} />))
    expect(sections).toHaveLength(RIFT_SCENES.length)
    const levels = sections.map(section => section.match(/<h[12](?=[ >])/g))
    expect(levels).toEqual([['<h1'], ...RIFT_SCENES.slice(1).map(() => ['<h2'])])
  })

  it.each(stories)('closes the %s story with the legal notice', (_, story) => {
    const last = textOf(sectionsOf(renderToStaticMarkup(<RiftStory story={story} />)).at(-1) ?? '')
    expect(last).toContain(story.notice)
    expect(last).toContain(`Data Dragon ${DATA_DRAGON_VERSION}`)
  })

  it('writes the figures without the engine', () => {
    const text = textOf(renderToStaticMarkup(<RiftStory story={fullStory} />))
    for (const figure of [
      '1 200 parties, 55 % de victoires',
      '7 parties contre l’IA mises à part',
      'Darius te résiste',
      '2 morts, 1 élimination',
      '30 de tes 50 morts',
    ]) {
      expect(text).toContain(figure)
    }
  })

  it('says where the figures come from', () => {
    expect(renderToStaticMarkup(<RiftStory story={showcaseStory} />)).toMatch(
      /data-provenance="showcase"[^>]*>Parties de démonstration</
    )
    expect(renderToStaticMarkup(<RiftStory story={fullStory} />)).toContain(
      'data-provenance="published"'
    )
  })
})
