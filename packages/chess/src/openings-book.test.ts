import { describe, expect, it } from 'bun:test'
import { identifyOpening } from './openings-book'

const eco = (slug: string) =>
  identifyOpening([], { ECOUrl: `https://www.chess.com/openings/${slug}` })

describe('identifyOpening', () => {
  it('reads the name of a Chess.com address, without its moves', () => {
    expect(eco('Caro-Kann-Defense...3.d3-dxe4').name).toBe('Caro Kann Defense')
    expect(eco('Philidor-Defense-3.d4-exd4').name).toBe('Philidor Defense')
    expect(eco('Caro-Kann-Defense-Advance-Short-Variation-with-4...e6').name).toBe(
      'Caro Kann Defense Advance Short Variation'
    )
  })

  it('groups the variations of an opening under one French family', () => {
    expect(eco('Caro-Kann-Defense-Exchange-Variation').family).toBe('Caro-Kann')
    expect(eco('Van-t-Kruijs-Opening').family).toBe('Van ’t Kruijs')
    expect(eco('Closed-Sicilian-Defense-Traditional-Line').family).toBe('Sicilienne')
    expect(eco('Queens-Gambit-Declined-Chigorin-Defense').family).toBe('Gambit dame')
    expect(eco('Nimzowitsch-Defense-Scandinavian-Variation').family).toBe('Nimzowitsch')
  })

  it('names an unlisted family after its first two words', () => {
    expect(eco('Saragossa-Opening-Some-Line').family).toBe('Saragossa Opening')
  })

  it('falls back to the moves when Chess.com has no name', () => {
    const caroKann = ['e2e4', 'c7c6']
    const undefinedUrl = { ECOUrl: 'https://www.chess.com/openings/Undefined' }
    expect(identifyOpening(caroKann, undefinedUrl).family).toBe('Caro-Kann')
    expect(identifyOpening(caroKann, {}).name).toBe('Défense Caro-Kann')
    expect(identifyOpening([], {}).family).toBe('Autres')
  })
})
