import { describe, expect, it } from 'vitest'
import { activeRiftSection } from './rift-shell'

describe('activeRiftSection', () => {
  it('marks exactly one section, detail pages keeping their parent', () => {
    expect(activeRiftSection('/rift')).toBe('univers')
    expect(activeRiftSection('/rift/')).toBe('univers')
    expect(activeRiftSection('/rift/identite')).toBe('identite')
    expect(activeRiftSection('/rift/parties/EUW1_7')).toBe('parties')
    expect(activeRiftSection('/rift/reglages')).toBe('reglages')
  })

  it('leaves pages outside the navigation unmarked', () => {
    expect(activeRiftSection('/rift/legal')).toBeNull()
  })
})
