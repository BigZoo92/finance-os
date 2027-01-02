// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react'
import type { ComponentProps, ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type MockMatch = { staticData?: { domain?: string; layout?: string } }

const FINANCE_MATCHES: MockMatch[] = [{}, { staticData: {} }, { staticData: { domain: 'finance' } }]

const { usePrefersReducedMotionMock, useAdminSessionLossWatchMock, routerState } = vi.hoisted(
  () => ({
    usePrefersReducedMotionMock: vi.fn<() => boolean>(),
    useAdminSessionLossWatchMock: vi.fn<() => void>(),
    routerState: { location: { pathname: '/ia/memoire' }, matches: [] as MockMatch[] },
  })
)

vi.mock('@tanstack/react-router', () => ({
  createFileRoute: () => (options: unknown) => options,
  Outlet: () => <p>Contenu</p>,
  useRouterState: ({ select }: { select: (state: typeof routerState) => unknown }) =>
    select(routerState),
}))

vi.mock('motion/react', () => ({
  AnimatePresence: ({ children }: { children: ReactNode }) => children,
  motion: {
    div: ({
      initial,
      exit,
      children,
      ...props
    }: ComponentProps<'div'> & { initial?: unknown; exit?: unknown }) => (
      <div
        data-initial={JSON.stringify(initial)}
        {...(exit === undefined ? {} : { 'data-exit': JSON.stringify(exit) })}
        {...props}
      >
        {children}
      </div>
    ),
  },
}))

vi.mock('@/components/shell/command-palette', () => ({ CommandPalette: () => null }))
vi.mock('@/components/shell/mobile-nav', () => ({
  MobileNav: () => null,
  MobileTopBar: () => null,
}))
vi.mock('@/components/shell/top-navbar', () => ({ TopNavbar: () => null }))
vi.mock('@/lib/use-prefers-reduced-motion', () => ({
  usePrefersReducedMotion: usePrefersReducedMotionMock,
}))
vi.mock('@/features/auth-session-loss', () => ({
  useAdminSessionLossWatch: useAdminSessionLossWatchMock,
}))

import { AppLayout } from './_app'

beforeEach(() => {
  routerState.matches = FINANCE_MATCHES
})

afterEach(() => {
  cleanup()
  usePrefersReducedMotionMock.mockReset()
})

describe('AppLayout domain chrome', () => {
  it('sets the matched route domain on the shell root with the standard container', () => {
    usePrefersReducedMotionMock.mockReturnValue(false)

    const { container } = render(<AppLayout />)

    const shell = container.querySelector('[data-shell]')
    expect(shell?.getAttribute('data-domain')).toBe('finance')
    expect(shell?.getAttribute('data-layout')).toBe('standard')
  })

  it('leaves the hub without a domain', () => {
    usePrefersReducedMotionMock.mockReturnValue(false)
    routerState.matches = [{}, { staticData: {} }, { staticData: {} }]

    const { container } = render(<AppLayout />)

    expect(container.querySelector('[data-shell]')?.hasAttribute('data-domain')).toBe(false)
  })

  it('gives an immersive route a full-bleed main', () => {
    usePrefersReducedMotionMock.mockReturnValue(false)
    routerState.matches = [{}, { staticData: { domain: 'rift', layout: 'immersive' } }]

    const { container } = render(<AppLayout />)

    const shell = container.querySelector('[data-shell]')
    expect(shell?.getAttribute('data-domain')).toBe('rift')
    expect(shell?.getAttribute('data-layout')).toBe('immersive')
    expect(screen.getByRole('main').id).toBe('main-content')
  })
})

describe('AppLayout route transition', () => {
  it('uses the hydration-safe reduced-motion state to remove route entrance and exit motion', () => {
    usePrefersReducedMotionMock.mockReturnValue(true)

    render(<AppLayout />)

    const content = screen.getByText('Contenu').parentElement
    expect(usePrefersReducedMotionMock).toHaveBeenCalledOnce()
    expect(content?.getAttribute('data-initial')).toBe('false')
    expect(content?.hasAttribute('data-exit')).toBe(false)
  })

  it('keeps the canonical short route transition when motion is allowed', () => {
    usePrefersReducedMotionMock.mockReturnValue(false)

    render(<AppLayout />)

    const content = screen.getByText('Contenu').parentElement
    expect(content?.getAttribute('data-initial')).toBe('{"opacity":0,"y":8}')
    expect(content?.getAttribute('data-exit')).toBe('{"opacity":0,"y":-4}')
  })

  it('watches for a lost admin session across every app page', () => {
    usePrefersReducedMotionMock.mockReturnValue(false)

    render(<AppLayout />)

    expect(useAdminSessionLossWatchMock).toHaveBeenCalled()
  })
})
