/**
 * ChessStage: the only entry to CHESS LAB 3D scenes. The R3F module is a lazy,
 * route-split chunk loaded only on the client, only when WebGL exists and the
 * viewer did not pick the 2D view. The 2D alternative renders for SSR, WebGL
 * absence, a load or GPU failure, and on request. `data-scene` exposes the state
 * for tests and support ("3d", "2d", "no-webgl", "failed").
 */
import { css } from '@finance-os/styled-system/css'
import { Button } from '@finance-os/ui/components'
import { Component, type ComponentType, type ReactNode, Suspense, useState } from 'react'
import { useIsClient } from '@/lib/use-is-client'
import { usePrefersReducedMotion } from '@/lib/use-prefers-reduced-motion'
import { SCENE } from '../palette'

export const hasWebGl = () => {
  if (typeof document === 'undefined') return false
  try {
    const canvas = document.createElement('canvas')
    return Boolean(canvas.getContext('webgl2') ?? canvas.getContext('webgl'))
  } catch {
    return false
  }
}

class SceneBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  override render() {
    return this.state.failed ? (
      <div data-scene="failed">{this.props.fallback}</div>
    ) : (
      this.props.children
    )
  }
}

const frame = css({ display: 'grid', gap: '2', minW: '0' })
const bar = css({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: '3',
  flexWrap: 'wrap',
})
const hint = css({ textStyle: 'xs', color: 'muted.foreground' })
const stage = css({
  position: 'relative',
  w: 'full',
  rounded: 'surface',
  overflow: 'hidden',
  borderWidth: '1px',
  borderColor: 'border',
  '&:focus-within': {
    outlineWidth: '2px',
    outlineStyle: 'solid',
    outlineColor: 'domain.accent',
    outlineOffset: '2px',
  },
})
const status = css({
  position: 'absolute',
  inset: '0',
  display: 'grid',
  placeItems: 'center',
  textStyle: 'xs',
  color: 'muted.foreground',
})

export type SceneCommonProps = { reducedMotion: boolean }

export function ChessStage<P extends object>({
  Scene,
  props,
  fallback,
  label,
  height = 440,
  keys = 'Flèches pour tourner, plus et moins pour zoomer.',
}: {
  Scene: ComponentType<P & SceneCommonProps>
  props: P
  fallback: ReactNode
  label: string
  height?: number
  keys?: string
}) {
  const isClient = useIsClient()
  const reducedMotion = usePrefersReducedMotion()
  const [view, setView] = useState<'3d' | '2d'>('3d')
  const webgl = isClient && hasWebGl()
  const show3d = webgl && view === '3d'
  const state = !isClient ? '2d' : !webgl ? 'no-webgl' : view

  return (
    <figure className={frame} aria-label={label} data-scene={state}>
      <div className={bar}>
        <figcaption className={hint}>
          {webgl
            ? view === '3d'
              ? `Glisser ou ${keys.charAt(0).toLowerCase()}${keys.slice(1)}`
              : 'Vue 2D accessible'
            : 'Vue 2D, WebGL indisponible'}
        </figcaption>
        {webgl ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-pressed={view === '2d'}
            onClick={() => setView(view === '3d' ? '2d' : '3d')}
          >
            {view === '3d' ? 'Vue 2D' : 'Vue 3D'}
          </Button>
        ) : null}
      </div>
      {show3d ? (
        <div
          className={stage}
          style={{
            height,
            background: `radial-gradient(120% 90% at 50% 30%, ${SCENE.basalt}, ${SCENE.obsidian} 70%)`,
          }}
        >
          <SceneBoundary fallback={fallback}>
            <Suspense
              fallback={
                <div role="status" className={status}>
                  Chargement de la scène
                </div>
              }
            >
              <Scene {...props} reducedMotion={reducedMotion} />
            </Suspense>
          </SceneBoundary>
        </div>
      ) : (
        fallback
      )}
    </figure>
  )
}
