import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { token } from '@finance-os/styled-system/tokens'
import { Button } from '@finance-os/ui/components'
/**
 * SceneFrame: the only entry to RIFT//OS 3D scenes. The R3F module is loaded lazily
 * (route-split chunk, never in the shell), only on the client, only when WebGL exists and the
 * viewer did not choose the 2D view. The 2D alternative is always in the server markup
 * (visually hidden while the scene loads, so the stage keeps its height and nothing shifts), and
 * it takes over on WebGL absence, load failure and on request.
 *
 * Every scene answers one question (the caption) and explains every encoding (the legend).
 */
import { ArrowCounterClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowCounterClockwise'
import { CubeIcon } from '@phosphor-icons/react/dist/csr/Cube'
import { TableIcon } from '@phosphor-icons/react/dist/csr/Table'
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

/** Observatory sky, derived from the Rift accent: deep night blue in dark, pale chart paper in light. */
const stage = css({
  position: 'relative',
  w: 'full',
  rounded: 'surface',
  overflow: 'hidden',
  borderWidth: '1px',
  borderColor: 'border',
  bg: 'oklch(from {colors.domain.accent} 0.975 0.012 h)',
  bgImage:
    'radial-gradient(120% 95% at 50% 35%, oklch(from {colors.domain.accent} 0.99 0.02 h), transparent 70%)',
  _dark: {
    bg: 'oklch(from {colors.domain.accent} 0.17 0.045 h)',
    bgImage:
      'radial-gradient(110% 90% at 50% 38%, oklch(from {colors.domain.accent} 0.26 0.07 h), transparent 72%)',
  },
})

const srOnly = css({ srOnly: true })

export type LegendItem = {
  kind: 'dot' | 'ring' | 'shell' | 'line' | 'dash' | 'size' | 'faded'
  tone: 'accent' | 'positive' | 'negative' | 'muted' | 'foreground'
  label: string
}

const TONE = {
  accent: 'colors.domain.accent',
  positive: 'colors.positive',
  negative: 'colors.negative',
  muted: 'colors.muted.foreground',
  foreground: 'colors.foreground',
} as const

function LegendMark({ kind, tone }: Pick<LegendItem, 'kind' | 'tone'>) {
  const color = token(TONE[tone])
  return (
    <svg
      width="22"
      height="16"
      viewBox="0 0 22 16"
      aria-hidden="true"
      className={css({ flexShrink: 0 })}
    >
      {kind === 'dot' ? <circle cx="11" cy="8" r="5.5" fill={color} /> : null}
      {kind === 'faded' ? <circle cx="11" cy="8" r="5.5" fill={color} fillOpacity="0.3" /> : null}
      {kind === 'ring' ? (
        <circle cx="11" cy="8" r="5" fill="none" stroke={color} strokeWidth="1.8" />
      ) : null}
      {kind === 'shell' ? (
        <circle
          cx="11"
          cy="8"
          r="6.5"
          fill={color}
          fillOpacity="0.1"
          stroke={color}
          strokeOpacity="0.7"
        />
      ) : null}
      {kind === 'size' ? (
        <>
          <circle cx="5" cy="10" r="2.5" fill={color} />
          <circle cx="15" cy="8" r="5.5" fill={color} />
        </>
      ) : null}
      {kind === 'line' ? (
        <line x1="1" x2="21" y1="8" y2="8" stroke={color} strokeWidth="2.5" strokeLinecap="round" />
      ) : null}
      {kind === 'dash' ? (
        <line
          x1="1"
          x2="21"
          y1="8"
          y2="8"
          stroke={color}
          strokeWidth="2"
          strokeDasharray="4 3"
          strokeLinecap="round"
        />
      ) : null}
    </svg>
  )
}

/** One entry per encoding of the scene. Text in text tokens, identity on the mark beside it. */
export function SceneLegend({ items }: { items: readonly LegendItem[] }) {
  return (
    <styled.ul
      display="flex"
      flexWrap="wrap"
      gap="2"
      columnGap="5"
      textStyle="xs"
      color="muted.foreground"
      aria-label="Légende"
    >
      {items.map(item => (
        <styled.li key={item.label} display="inline-flex" alignItems="center" gap="1.5" minH="6">
          <LegendMark kind={item.kind} tone={item.tone} />
          {item.label}
        </styled.li>
      ))}
    </styled.ul>
  )
}

export type SceneCommonProps = { reducedMotion: boolean; resetKey: number }

const control = css({ gap: '1.5', minH: '11', '& svg': { flexShrink: 0 } })

export function SceneFrame<P extends object>({
  Scene,
  props,
  fallback,
  label,
  question,
  legend,
  height = 420,
}: {
  Scene: ComponentType<P & SceneCommonProps>
  props: P
  fallback: ReactNode
  label: string
  /** The one question the scene answers, shown as its caption. */
  question?: string
  legend?: readonly LegendItem[]
  height?: number
}) {
  const isClient = useIsClient()
  const reducedMotion = usePrefersReducedMotion()
  const [view, setView] = useState<'3d' | '2d'>('3d')
  const [resetKey, setResetKey] = useState(0)
  const webgl = isClient && hasWebGl()
  const show3d = webgl && view === '3d'
  // Before hydration the stage holds its place; the 2D view is in the markup for no-JS readers.
  const pending = !isClient

  return (
    <styled.figure display="grid" gap="3" aria-label={label}>
      <styled.div
        display="flex"
        justifyContent="space-between"
        alignItems="center"
        gap="3"
        flexWrap="wrap"
      >
        <styled.figcaption textStyle="sm" color="foreground" fontWeight="medium">
          {webgl || pending ? question : 'Vue 2D (WebGL indisponible)'}
        </styled.figcaption>
        {webgl ? (
          <styled.div display="flex" gap="2">
            {show3d ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className={control}
                onClick={() => setResetKey(key => key + 1)}
              >
                <ArrowCounterClockwiseIcon size={20} aria-hidden="true" />
                Recentrer
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              variant="outline"
              className={control}
              onClick={() => setView(view === '3d' ? '2d' : '3d')}
            >
              {view === '3d' ? (
                <TableIcon size={20} aria-hidden="true" />
              ) : (
                <CubeIcon size={20} aria-hidden="true" />
              )}
              {view === '3d' ? 'Vue 2D' : 'Vue 3D'}
            </Button>
          </styled.div>
        ) : null}
      </styled.div>
      {show3d || pending ? (
        <>
          <div className={stage} style={{ height }} data-scene-stage="">
            {show3d ? (
              <SceneErrorBoundary fallback={fallback}>
                <Suspense
                  fallback={
                    <styled.div role="status" p="4" textStyle="xs" color="muted.foreground">
                      Chargement de la scène
                    </styled.div>
                  }
                >
                  <Scene {...props} reducedMotion={reducedMotion} resetKey={resetKey} />
                </Suspense>
              </SceneErrorBoundary>
            ) : null}
          </div>
          {pending ? <div className={srOnly}>{fallback}</div> : null}
          {legend && legend.length > 0 ? <SceneLegend items={legend} /> : null}
        </>
      ) : (
        fallback
      )}
    </styled.figure>
  )
}
