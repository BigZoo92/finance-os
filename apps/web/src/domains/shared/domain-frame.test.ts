import { describe, expect, it } from 'vitest'
import { activeSectionTo, revealInRow } from './domain-frame'

const SECTIONS = [
  { to: '/rift', label: 'Univers' },
  { to: '/rift/parties', label: 'Parties' },
  { to: '/rift/champions', label: 'Champions' },
  { to: '/rift/reglages', label: 'Réglages' },
]

describe('activeSectionTo', () => {
  it('marks the overview only on itself', () => {
    expect(activeSectionTo('/rift', SECTIONS, '/rift')).toBe('/rift')
    expect(activeSectionTo('/rift/', SECTIONS, '/rift')).toBe('/rift')
    expect(activeSectionTo('/rift/parties', SECTIONS, '/rift')).toBe('/rift/parties')
  })

  it('keeps the section of a detail page and ignores look-alike prefixes', () => {
    expect(activeSectionTo('/rift/parties/EUW1_42', SECTIONS, '/rift')).toBe('/rift/parties')
    expect(activeSectionTo('/rift/partiesx', SECTIONS, '/rift')).toBeNull()
    expect(activeSectionTo('/rift/meta', SECTIONS, '/rift')).toBeNull()
  })
})

describe('revealInRow', () => {
  const rect = (left: number, right: number) => ({ left, right }) as DOMRect
  const setup = (tab: [number, number]) => {
    const row = {
      scrollLeft: 0,
      scrollWidth: 900,
      clientWidth: 390,
      getBoundingClientRect: () => rect(0, 390),
    }
    const element = {
      parentElement: row,
      getBoundingClientRect: () => rect(...tab),
    } as unknown as HTMLElement
    return { row, element }
  }

  it('scrolls the row (not the page) so a tab past the right edge comes into view', () => {
    const { row, element } = setup([420, 500])
    revealInRow(element)
    expect(row.scrollLeft).toBe(134)
  })

  it('leaves a visible tab alone', () => {
    const { row, element } = setup([40, 120])
    revealInRow(element)
    expect(row.scrollLeft).toBe(0)
  })
})
