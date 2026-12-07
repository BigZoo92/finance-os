/**
 * SceneFrame: the only entry to RIFT//OS 3D scenes. The R3F module is loaded
 * lazily (route-split chunk, never in the shell), only on the client, only when
 * WebGL exists and the viewer did not choose the 2D view. The 2D alternative is
 * always rendered for SSR, WebGL absence, load failure and on request.
 */
import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { Button } from '@finance-os/ui/components'
import { Component, type ComponentType, type ReactNode, Suspense, useState } from 'react'
import { useIsClient } from '@/lib/use-is-client'
import { usePrefersReducedMotion } from '@/lib/use-prefers-reduced-motion'

export const hasWebGl = () => {
  if (typeof document === 'undefined') return false
  try {
    const canvas = document.createElement('canvas')
    return Boolean(canvas.getContext('webgl2') ?? canvas.getContext('webgl'))
  } catch {
    return false
  }
}

class SceneErrorBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  override render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

const stage = css({
  position: 'relative',
  w: 'full',
  rounded: 'surface',
  overflow: 'hidden',
  borderWidth: '1px',
  borderColor: 'border',
  // Local observatory ground for scenes only (contract §4: scene palettes stay in the domain).
  bg: 'surface.0',
  bgImage:
    'radial-gradient(120% 90% at 50% 40%, oklch(from {colors.domain.accent} l c h / 10%), transparent 70%)',
})

export type SceneCommonProps = { reducedMotion: boolean }

export function SceneFrame<P extends object>({
  Scene,
  props,
  fallback,
  label,
  height = 420,
}: {
  Scene: ComponentType<P & SceneCommonProps>
  props: P
  fallback: ReactNode
  label: string
  height?: number
}) {
  const isClient = useIsClient()
  const reducedMotion = usePrefersReducedMotion()
  const [view, setView] = useState<'3d' | '2d'>('3d')
  const webgl = isClient && hasWebGl()
  const show3d = webgl && view === '3d'

  return (
    <styled.figure display="grid" gap="2" aria-label={label}>
      <styled.div
        display="flex"
        justifyContent="space-between"
        alignItems="center"
        gap="3"
        flexWrap="wrap"
      >
        <styled.figcaption textStyle="xs" color="muted.foreground">
          {webgl
            ? 'Glisser pour tourner. Pincer, ou cliquer puis molette, pour zoomer. Vue 2D disponible.'
            : 'Vue 2D (WebGL indisponible)'}
        </styled.figcaption>
        {webgl ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setView(view === '3d' ? '2d' : '3d')}
          >
            {view === '3d' ? 'Vue 2D accessible' : 'Vue 3D'}
          </Button>
        ) : null}
      </styled.div>
      {show3d ? (
        <div className={stage} style={{ height }}>
          <SceneErrorBoundary fallback={fallback}>
            <Suspense
              fallback={
                <styled.div role="status" p="4" textStyle="xs" color="muted.foreground">
                  Chargement de la scène
                </styled.div>
              }
            >
              <Scene {...props} reducedMotion={reducedMotion} />
            </Suspense>
          </SceneErrorBoundary>
        </div>
      ) : (
        fallback
      )}
    </styled.figure>
  )
}
