// @vitest-environment jsdom

import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const STORAGE_KEY = 'finance-os:cockpit:available-last-seen'

// Fresh module per test: the "already mounted on the client" flag is module state.
const load = async () => (await import('./rolling-amount')).RollingAmount

beforeEach(() => {
  vi.resetModules()
  window.localStorage.clear()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('RollingAmount', () => {
  it('never rolls on the first (hydration) render, even with an older stored value', async () => {
    const RollingAmount = await load()
    window.localStorage.setItem(STORAGE_KEY, '1 000,00 €')
    const { container } = render(<RollingAmount value={1234.56} />)

    expect(container.querySelector('[data-rolling]')).toBeNull()
    expect(container.textContent).toMatch(/1\s234,56\s€/)
  })

  it('rolls only the digits that changed since the last visit on a later client mount', async () => {
    const RollingAmount = await load()
    const first = render(<RollingAmount value={1234.56} />)
    first.unmount()

    const { container } = render(<RollingAmount value={1294.51} />)
    const rolling = container.querySelector('[data-rolling]')
    expect(rolling).not.toBeNull()
    expect(rolling?.getAttribute('aria-hidden')).toBe('true')
    const animated = [...container.querySelectorAll('[style*="animation-delay"]')].map(
      node => node.textContent
    )
    expect(animated).toEqual(['9', '1'])
    // The full amount is still announced once, as visually hidden text.
    expect(container.querySelector('[data-rolling]')?.previousElementSibling?.textContent).toMatch(
      /1\s294,51\s€/
    )
  })

  it('renders statically when the amount did not change or storage is blocked', async () => {
    const RollingAmount = await load()
    render(<RollingAmount value={42} />).unmount()
    const same = render(<RollingAmount value={42} />)
    expect(same.container.querySelector('[data-rolling]')).toBeNull()
    same.unmount()

    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    const blocked = render(<RollingAmount value={43} />)
    expect(blocked.container.querySelector('[data-rolling]')).toBeNull()
    expect(blocked.container.textContent).toMatch(/43,00\s€/)
  })
})
