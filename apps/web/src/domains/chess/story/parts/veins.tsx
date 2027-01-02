import { css } from '@finance-os/styled-system/css'
import { type KeyboardEvent, useId, useRef } from 'react'
import { frenchSan, plural } from '../model/format'
import { type Vein, type VeinFrame, type VeinLayout, veinLine } from '../model/veins'

/** The opening tree drawn as veins. One tab stop, the arrows follow the branches. */

const drawing = css({
  position: 'absolute',
  inset: '0',
  w: 'full',
  h: 'full',
  pointerEvents: 'none',
  '& path': {
    fill: 'none',
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    transitionProperty: 'opacity',
    transitionDuration: 'normal',
  },
  '& [data-hit]': {
    stroke: 'transparent',
    pointerEvents: 'stroke',
    cursor: 'pointer',
  },
  // The outline boxes the whole branch: the line itself lights up too.
  '& [data-hit]:focus-visible': { stroke: '#5465f073' },
  '& text': {
    fontSize: { base: '13px', md: '14px' },
    fontWeight: '600',
    fill: '#160a07',
    paintOrder: 'stroke',
    stroke: '#efecea',
    strokeWidth: '5px',
    strokeLinejoin: 'round',
    transitionProperty: 'opacity',
    transitionDuration: 'normal',
  },
  '& [data-dim]': { opacity: '0.36' },
  '& text[data-dim]': { opacity: '0.75' },
  '[data-mode=static] &': { position: 'relative', h: 'auto', overflow: 'visible' },
})

const neighbour = (vein: Vein, key: string, { veins }: VeinLayout) => {
  if (key === 'ArrowRight') return vein.children[0]
  if (key === 'ArrowLeft') return vein.parent ?? undefined
  if (key !== 'ArrowUp' && key !== 'ArrowDown') return undefined
  const level = veins.filter(({ depth }) => depth === vein.depth).sort((a, b) => a.y - b.y)
  return level[level.indexOf(vein) + (key === 'ArrowDown' ? 1 : -1)]
}

const veinLabel = (vein: Vein) =>
  `${veinLine(vein)
    .map(({ node }) => frenchSan(node.san))
    .join(' ')}, ${plural(vein.node.score.games, 'partie')}`

export function Veins({
  layout,
  frame,
  selected,
  isLit,
  average,
  onSelect,
}: {
  readonly layout: VeinLayout
  readonly frame: VeinFrame
  readonly selected: Vein | null
  readonly isLit: (vein: Vein) => boolean
  readonly average: number | null
  readonly onSelect: (vein: Vein) => void
}) {
  const filterId = useId()
  const rootRef = useRef<SVGSVGElement>(null)
  const { trunk, veins, labels } = layout
  const focusable = selected ?? veins[0]

  const walk = (event: KeyboardEvent) => {
    if (!focusable) return
    const next = neighbour(focusable, event.key, layout)
    if (event.key.startsWith('Arrow')) event.preventDefault()
    if (!next) return
    onSelect(next)
    const branches = rootRef.current?.querySelectorAll<SVGPathElement>('[data-hit]')
    branches?.[veins.indexOf(next)]?.focus({ preventScroll: true })
  }

  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the keys come from the focused branch and bubble up here
    <svg
      ref={rootRef}
      className={drawing}
      viewBox={`0 0 ${frame.width} ${frame.height}`}
      role="group"
      aria-label="Arbre de tes ouvertures"
      data-veins=""
      data-arrows=""
      onKeyDown={walk}
    >
      <defs>
        <filter id={filterId} x="-2%" y="-2%" width="104%" height="104%">
          <feTurbulence type="fractalNoise" baseFrequency=".035" numOctaves="3" seed="4" />
          <feDisplacementMap
            in="SourceGraphic"
            scale="9"
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>
      </defs>
      <g filter={`url(#${filterId})`}>
        <path d={trunk.path} stroke="#2b2630" strokeWidth={trunk.thickness} />
        {veins.map(vein => (
          <path
            key={vein.path}
            d={vein.path}
            stroke={(vein.node.score.score ?? 0) > (average ?? 0) ? '#b9661f' : '#2b2630'}
            strokeWidth={vein.thickness.toFixed(1)}
            data-dim={isLit(vein) ? undefined : ''}
          />
        ))}
      </g>
      <g>
        {veins.map(vein => (
          <path
            key={vein.path}
            d={vein.path}
            strokeWidth={Math.max(18, vein.thickness + 8)}
            role="button"
            aria-label={veinLabel(vein)}
            aria-pressed={vein === selected}
            tabIndex={vein === focusable ? 0 : -1}
            data-hit=""
            onPointerEnter={() => onSelect(vein)}
            onClick={() => onSelect(vein)}
          />
        ))}
      </g>
      <g aria-hidden="true">
        {labels.map(({ vein, x, y }) => (
          <text
            key={vein.path}
            x={x.toFixed(0)}
            y={y.toFixed(0)}
            textAnchor="end"
            data-dim={isLit(vein) ? undefined : ''}
          >
            {frenchSan(vein.node.san)}
          </text>
        ))}
      </g>
    </svg>
  )
}
