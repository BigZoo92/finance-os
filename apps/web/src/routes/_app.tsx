import { css, cva } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { createFileRoute, Outlet, useRouterState } from '@tanstack/react-router'
import { AnimatePresence, motion } from 'motion/react'
import { CommandPalette } from '@/components/shell/command-palette'
import { MobileNav, MobileTopBar } from '@/components/shell/mobile-nav'
import { TopNavbar } from '@/components/shell/top-navbar'
import { useRouteDomain, useRouteLayout } from '@/domains/shared/use-shell-state'
import { useAdminSessionLossWatch } from '@/features/auth-session-loss'
import { usePrefersReducedMotion } from '@/lib/use-prefers-reduced-motion'

export const Route = createFileRoute('/_app')({
  component: AppLayout,
})

const main = cva({
  base: { w: 'full' },
  variants: {
    layout: {
      standard: {
        mx: 'auto',
        maxW: 'calc(1240px + 2.5rem)',
        px: '5',
        pb: '28',
        pt: '5',
        lg: { pt: '9', pb: '14' },
      },
      // Full-bleed canvas: no container, no padding; the navbars float over it.
      immersive: { position: 'relative', minH: '100dvh' },
    },
  },
})

/**
 * AppShell — canonical Command Pixel shell, domain aware (BigZoo-OS).
 *
 * The deepest matched route's `staticData.domain` sets `data-domain` on the shell root, which
 * swaps the `domain.*` accent tokens in CSS (no React context). `staticData.layout` picks the
 * standard 1240px container or the immersive full-bleed canvas. Desktop: contained floating
 * navbar with the domain switcher. Mobile: brand top row and the domain's bottom tabs.
 */
export function AppLayout() {
  const locationKey = useRouterState({ select: state => state.location.pathname })
  const domain = useRouteDomain()
  const layout = useRouteLayout()
  const prefersReducedMotion = usePrefersReducedMotion()
  useAdminSessionLossWatch()

  return (
    <styled.div
      data-shell=""
      {...(domain ? { 'data-domain': domain } : {})}
      data-layout={layout}
      position="relative"
      minH="100vh"
      bg="background"
      color="foreground"
    >
      <TopNavbar domain={domain} layout={layout} />
      <MobileTopBar domain={domain} layout={layout} />

      <main id="main-content" className={main({ layout })}>
        <AnimatePresence mode="wait">
          <motion.div
            key={locationKey}
            initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            {...(prefersReducedMotion ? {} : { exit: { opacity: 0, y: -4 } })}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className={css({ w: 'full' })}
          >
            <Outlet />
          </motion.div>
        </AnimatePresence>
      </main>

      <MobileNav domain={domain} />
      <CommandPalette domain={domain} />
    </styled.div>
  )
}
