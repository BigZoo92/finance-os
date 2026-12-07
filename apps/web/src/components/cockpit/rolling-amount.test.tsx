// @vitest-environment jsdom

import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Fresh module per test: "already mounted" and the last seen amount are module state.
const load = async () => (await import('./rolling-amount')).RollingAmount

beforeEach(() => {
  vi.resetModules()
  window.localStorage.clear()
  window.sessionStorage.clear()
})
afterEach(cleanup)

describe('RollingAmount', () => {
  it('never rolls on the first (hydration) render', async () => {
    const RollingAmount = await load()
    const { container } = render(<RollingAmount value={1234.56} />)

    expect(container.querySelector('[data-rolling]')).toBeNull()
    expect(container.textContent).toMatch(/1\s234,56\s€/)
  })

  it('rolls only the digits that changed since the last visit on a later client mount', async () => {
    const RollingAmount = await load()
    render(<RollingAmount value={1234.56} />).unmount()

    const { container } = render(<RollingAmount value={1294.51} />)
    const rolling = container.querySelector('[data-rolling]')
    expect(rolling?.getAttribute('aria-hidden')).toBe('true')
    const animated = [...container.querySelectorAll('[style*="animation-delay"]')].map(
      node => node.textContent
    )
    expect(animated).toEqual(['9', '1'])
    // The full amount is still announced once, as visually hidden text.
    expect(rolling?.previousElementSibling?.textContent).toMatch(/1\s294,51\s€/)
  })

  it('renders statically when the amount did not change', async () => {
    const RollingAmount = await load()
    render(<RollingAmount value={42} />).unmount()
    const same = render(<RollingAmount value={42} />)
    expect(same.container.querySelector('[data-rolling]')).toBeNull()
  })

  it('never writes the balance to browser storage', async () => {
    const RollingAmount = await load()
    render(<RollingAmount value={1234.56} />).unmount()
    render(<RollingAmount value={1294.51} />)
    expect(window.localStorage.length).toBe(0)
    expect(window.sessionStorage.length).toBe(0)
  })
})
