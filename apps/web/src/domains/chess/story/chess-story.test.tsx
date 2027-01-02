import type { ChessStoryDto } from '@finance-os/chess/story-contract'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ChessStory } from './chess-story'
import { emptyStory, fullStory, showcaseStory } from './fixtures/story.fixture'
import { chessScenes } from './model/scenes'

const render = (story: ChessStoryDto) =>
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <ChessStory story={story} />
    </QueryClientProvider>
  )

const sectionsOf = (markup: string) => markup.split(/<section(?=[^>]* id="chess-)/).slice(1)
const textOf = (markup: string) => markup.replaceAll(/<[^>]+>/g, '').replaceAll('\u00a0', ' ')

describe('ChessStory', () => {
  it('gives every scene a heading, the first one being the only h1', () => {
    const markup = render(fullStory)
    const sections = sectionsOf(markup)
    expect(sections).toHaveLength(chessScenes(fullStory).length)
    for (const section of sections) expect(section).toMatch(/<h[12][ >]/)
    expect(markup.match(/<h1[ >]/g)).toHaveLength(1)
    expect(sections[0]).toMatch(/<h1[ >]/)
  })

  it('writes the figures of the story without the engine', () => {
    const text = textOf(render(fullStory))
    for (const figure of [
      '1 234 parties, du 1er mars au 9 mars 2031',
      'Deux coups pour tomber à 880',
      '30 parties commencées entre 21 h et 22 h',
      '2 parties ont changé de camp',
      '3 fois en 2031',
      '1 de ces parties a fini en défaite',
      '3 sur 7',
    ]) {
      expect(text).toContain(figure)
    }
  })

  it('says where the figures come from', () => {
    expect(render(fullStory)).toContain('data-provenance="published"')
    const showcase = render(showcaseStory)
    expect(showcase).toMatch(/data-provenance="showcase">Parties de démonstration</)
    expect(textOf(showcase)).toContain('Aucun mat en un oublié sur 40 parties analysées')
  })

  it('closes with the unaffiliated notice, whatever the last scene is', () => {
    for (const story of [fullStory, emptyStory]) {
      const markup = render(story)
      expect(markup.split('Ce site n’est pas affilié à Chess.com')).toHaveLength(2)
      expect(sectionsOf(markup).at(-1)).toContain('Ce site n’est pas affilié à Chess.com')
    }
  })
})
