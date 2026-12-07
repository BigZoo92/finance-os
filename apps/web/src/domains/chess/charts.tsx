/**
 * CHESS LAB 2D charts: Advantage Flow Sankey (C-19), Ghost Board with its flow
 * field (C-10, C-19) and the client-side PNG export of posters (C-16).
 */
import { css } from '@finance-os/styled-system/css'
import { Button } from '@finance-os/ui/components'
import { useState } from 'react'
import { toApiUrl } from '@/lib/api'
import { tableClass } from './components'
import { SCENE } from './palette'
import { normalize } from './view-model'
import {
  FLOW_COLUMNS,
  FLOW_STATES,
  type FlowCell,
  type FlowLink,
  flowArrows,
  POSTER_EXPORT,
  posterFileName,
  sankeyLayout,
} from './viz'

/** State colours: brass (winning) to slate (losing) through metal grey. */
const STATE_COLOR: Record<string, string> = {
  Gagnant: SCENE.brass,
  Mieux: '#b8a46f',
  Égal: SCENE.metal,
  'Moins bien': '#7d8a99',
  Perdant: SCENE.slate,
}

export function AdvantageSankey({ links }: { links: readonly FlowLink[] }) {
  const [focus, setFocus] = useState<string | null>(null)
  const layout = sankeyLayout(links, { width: 640, height: 280 })
  const pad = { top: 22, left: 70 }
  const total = links.filter(l => l.source.startsWith('0:')).reduce((s, l) => s + l.value, 0)
  return (
    <figure className={css({ display: 'grid', gap: '2' })}>
      <svg
        viewBox={`0 0 ${layout.width + pad.left + 70} ${layout.height + pad.top + 6}`}
        className={css({ w: 'full', h: 'auto' })}
        role="img"
        aria-label={`Flux d’avantage sur ${total} parties entre quatre moments. Le tableau ci-dessous donne chaque flux.`}
      >
        <rect width="100%" height="100%" rx="10" fill={SCENE.obsidian} />
        {FLOW_COLUMNS.map((label, c) => (
          <text
            key={label}
            x={
              pad.left +
              (c / (FLOW_COLUMNS.length - 1)) * (layout.width - layout.nodeWidth) +
              layout.nodeWidth / 2
            }
            y="14"
            textAnchor="middle"
            fontSize="10"
            fill={SCENE.bone}
            fontFamily="Geist Mono, monospace"
          >
            {label}
          </text>
        ))}
        <g transform={`translate(${pad.left} ${pad.top})`}>
          {layout.links.map(link => {
            const lit = focus === null || focus === link.source || focus === link.target
            return (
              <path
                key={`${link.source}>${link.target}`}
                d={link.path}
                fill="none"
                stroke={STATE_COLOR[link.sourceState] ?? SCENE.metal}
                strokeOpacity={lit ? 0.5 : 0.08}
                strokeWidth={Math.max(1, link.width)}
              >
                <title>{`${link.sourceState} vers ${link.targetState} : ${link.value} parties`}</title>
              </path>
            )
          })}
          {layout.nodes.map(node => (
            <g
              key={node.id}
              onPointerEnter={() => setFocus(node.id)}
              onPointerLeave={() => setFocus(null)}
            >
              <rect
                x={node.x}
                y={node.y}
                width={layout.nodeWidth}
                height={Math.max(1, node.height)}
                rx="2"
                fill={STATE_COLOR[node.state] ?? SCENE.metal}
              >
                <title>{`${FLOW_COLUMNS[node.column]} ${node.state} : ${node.value} parties`}</title>
              </rect>
              {node.column === 0 || node.column === FLOW_COLUMNS.length - 1 ? (
                <text
                  x={node.column === 0 ? node.x - 6 : node.x + layout.nodeWidth + 6}
                  y={node.y + node.height / 2 + 3}
                  textAnchor={node.column === 0 ? 'end' : 'start'}
                  fontSize="10"
                  fill={SCENE.bone}
                  fontFamily="Geist Mono, monospace"
                >
                  {node.state} {node.value}
                </text>
              ) : null}
            </g>
          ))}
        </g>
      </svg>
      <details>
        <summary
          className={css({
            textStyle: 'sm',
            minH: '11',
            display: 'flex',
            alignItems: 'center',
            cursor: 'pointer',
          })}
        >
          Tableau des flux
        </summary>
        <table className={tableClass}>
          <thead>
            <tr>
              <th>De</th>
              <th>Vers</th>
              <th>Parties</th>
            </tr>
          </thead>
          <tbody>
            {layout.links.map(link => (
              <tr key={`${link.source}>${link.target}`}>
                <td>
                  {FLOW_COLUMNS[link.sourceColumn]} {link.sourceState}
                </td>
                <td>
                  {FLOW_COLUMNS[link.sourceColumn + 1]} {link.targetState}
                </td>
                <td data-num="">{link.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      <figcaption className={css({ textStyle: 'xs', color: 'muted.foreground' })}>
        États de haut en bas : {FLOW_STATES.join(', ')}. Survol d’un état pour isoler ses flux.
      </figcaption>
    </figure>
  )
}

/** Ghost Board heat map with the flow field drawn on top (mean displacement per departure square). */
export function FlowBoard({
  heat,
  flow,
  label,
  showFlow,
}: {
  heat: readonly number[]
  flow: readonly FlowCell[]
  label: string
  showFlow: boolean
}) {
  const scaled = normalize(heat)
  const cell = 40
  const arrows = flowArrows(flow, { size: 320 })
  const strongest = [...arrows].sort((a, b) => b.n - a.n).slice(0, 3)
  return (
    <svg
      viewBox="0 0 320 320"
      role="img"
      aria-label={`${label}.${showFlow ? ` Champ de flux : ${arrows.length} cases de départ, les plus fréquentes ${strongest.map(a => `${a.square} (${a.n})`).join(', ')}.` : ''}`}
      className={css({ w: 'full', maxW: '80', h: 'auto' })}
    >
      <defs>
        <marker
          id="chess-flow-head"
          viewBox="0 0 6 6"
          refX="5"
          refY="3"
          markerWidth="5"
          markerHeight="5"
          orient="auto-start-reverse"
        >
          <path d="M0 0 L6 3 L0 6 z" fill={SCENE.ivory} />
        </marker>
      </defs>
      {scaled.map((value, index) => {
        const file = index % 8
        const rank = Math.floor(index / 8)
        return (
          <rect
            key={index}
            x={file * cell}
            y={(7 - rank) * cell}
            width={cell - 1}
            height={cell - 1}
            fill={SCENE.ember}
            fillOpacity={0.06 + value * 0.9}
          />
        )
      })}
      {showFlow
        ? arrows.map(arrow => (
            <line
              key={arrow.square}
              x1={arrow.x1}
              y1={arrow.y1}
              x2={arrow.x2}
              y2={arrow.y2}
              stroke={SCENE.ivory}
              strokeOpacity={0.35 + arrow.weight * 0.6}
              strokeWidth={1 + arrow.weight * 1.6}
              markerEnd="url(#chess-flow-head)"
            />
          ))
        : null}
    </svg>
  )
}

const loadImage = (url: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image()
    image.addEventListener('load', () => resolve(image), { once: true })
    image.addEventListener('error', () => reject(new Error('poster image failed')), { once: true })
    image.src = url
  })

/**
 * Client-side PNG of a deterministic SVG poster: same SVG, same fixed raster size.
 * The download uses a local blob URL; nothing about the game goes into a shared URL.
 */
export function PosterPngButton({ gameId }: { gameId: string }) {
  const [state, setState] = useState<'idle' | 'busy' | 'error'>('idle')
  const exportPng = async () => {
    setState('busy')
    let svgUrl: string | null = null
    try {
      const response = await fetch(
        toApiUrl(`/chess/games/${encodeURIComponent(gameId)}/poster.svg`),
        { credentials: 'same-origin' }
      )
      if (!response.ok) throw new Error('poster unavailable')
      svgUrl = URL.createObjectURL(new Blob([await response.text()], { type: 'image/svg+xml' }))
      const image = await loadImage(svgUrl)
      const canvas = document.createElement('canvas')
      canvas.width = POSTER_EXPORT.width
      canvas.height = POSTER_EXPORT.height
      const context = canvas.getContext('2d')
      if (!context) throw new Error('canvas unavailable')
      context.drawImage(image, 0, 0, POSTER_EXPORT.width, POSTER_EXPORT.height)
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
      if (!blob) throw new Error('encode failed')
      const pngUrl = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = pngUrl
      link.download = posterFileName(gameId)
      link.click()
      setTimeout(() => URL.revokeObjectURL(pngUrl), 1000)
      setState('idle')
    } catch {
      setState('error')
    } finally {
      if (svgUrl) URL.revokeObjectURL(svgUrl)
    }
  }
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={state === 'busy'}
      onClick={() => void exportPng()}
      aria-label={`Exporter l’affiche ${gameId} en PNG`}
    >
      {state === 'error' ? 'Échec, réessayer' : 'PNG'}
    </Button>
  )
}
