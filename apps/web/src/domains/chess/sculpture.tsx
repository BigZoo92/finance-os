import { css } from '@finance-os/styled-system/css'
import { SCENE } from './palette'

/**
 * DNA sculpture (2D): each dimension is a facet whose radius is its value; missing
 * dimensions are drawn as an open notch, never as zero. The table next to it is
 * the accessible alternative and carries formula, n and limits.
 */
export function DnaSculpture({
  dimensions,
  ghost = null,
  selectedId = null,
}: {
  dimensions: readonly { id: string; label: string; value: number | null }[]
  /** Comparison window values, drawn as a dashed brass outline. */
  ghost?: readonly { id: string; value: number | null }[] | null
  selectedId?: string | null
}) {
  const size = 320
  const center = size / 2
  const radius = size / 2 - 36
  const count = Math.max(1, dimensions.length)
  const point = (index: number, value: number) => {
    const angle = (index / count) * Math.PI * 2 - Math.PI / 2
    return [
      center + Math.cos(angle) * radius * (value / 100),
      center + Math.sin(angle) * radius * (value / 100),
    ] as const
  }
  const outline = (values: readonly (number | null)[]) => {
    const points = values.map((value, i) => (value === null ? null : point(i, value)))
    return points
      .map((p, i) =>
        p ? `${i === 0 || !points[i - 1] ? 'M' : 'L'}${p[0].toFixed(1)} ${p[1].toFixed(1)}` : ''
      )
      .join(' ')
  }
  const facets = dimensions.map((d, i) => (d.value === null ? null : point(i, d.value)))
  const path = outline(dimensions.map(d => d.value))
  const ghostPath = ghost
    ? outline(dimensions.map(d => ghost.find(g => g.id === d.id)?.value ?? null))
    : ''
  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      className={css({ w: 'full', maxW: '80', h: 'auto' })}
      role="img"
      aria-label="Sculpture des dimensions, voir le tableau pour les valeurs"
    >
      <rect width={size} height={size} rx="14" fill={SCENE.obsidian} />
      {[25, 50, 75, 100].map(ring => (
        <circle
          key={ring}
          cx={center}
          cy={center}
          r={(radius * ring) / 100}
          fill="none"
          stroke={SCENE.graphite}
          strokeWidth="0.6"
        />
      ))}
      {dimensions.map((d, i) => {
        const [x, y] = point(i, 112)
        return (
          <text
            key={d.id}
            x={x}
            y={y}
            fill={d.value === null ? SCENE.graphite : SCENE.bone}
            fontSize="9"
            textAnchor="middle"
            fontFamily="Geist Mono, monospace"
          >
            {d.label}
          </text>
        )
      })}
      {ghostPath ? (
        <path
          d={ghostPath}
          fill="none"
          stroke={SCENE.brass}
          strokeWidth="1"
          strokeDasharray="3 4"
          strokeLinejoin="round"
        />
      ) : null}
      <path
        d={path}
        fill={SCENE.ivory}
        fillOpacity="0.12"
        stroke={SCENE.ivory}
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      {facets.map((p, i) =>
        p ? (
          <circle
            key={dimensions[i]?.id}
            cx={p[0]}
            cy={p[1]}
            r={dimensions[i]?.id === selectedId ? 5 : 2.5}
            fill={dimensions[i]?.id === selectedId ? SCENE.brass : SCENE.ember}
          />
        ) : null
      )}
    </svg>
  )
}

/** Tilt Landscape (2D): contour cells, darker means more expected-score lost per move. */
export function TerrainMap({
  cells,
}: {
  cells: readonly { x: number; y: number; n: number; height: number | null }[]
}) {
  const max = Math.max(0.0001, ...cells.map(c => c.height ?? 0))
  const cell = 48
  return (
    <svg
      viewBox={`0 0 ${6 * cell + 40} ${4 * cell + 30}`}
      className={css({ w: 'full', maxW: 'xl', h: 'auto' })}
      role="img"
      aria-label="Paysage du tilt : rang de la partie dans la session en abscisse, défaites consécutives avant la partie en ordonnée"
    >
      {cells.map(c => (
        <g key={`${c.x}-${c.y}`}>
          <rect
            x={40 + c.x * cell}
            y={(3 - c.y) * cell}
            width={cell - 2}
            height={cell - 2}
            rx="3"
            fill={c.height === null ? SCENE.basalt : SCENE.ember}
            fillOpacity={c.height === null ? 1 : 0.15 + (c.height / max) * 0.8}
          />
          <text
            x={40 + c.x * cell + cell / 2 - 1}
            y={(3 - c.y) * cell + cell / 2 + 3}
            textAnchor="middle"
            fontSize="9"
            fill={SCENE.bone}
            fontFamily="Geist Mono, monospace"
          >
            {c.n === 0 ? '' : c.n}
          </text>
        </g>
      ))}
      {[0, 1, 2, 3].map(y => (
        <text
          key={y}
          x="30"
          y={(3 - y) * cell + cell / 2 + 3}
          textAnchor="end"
          fontSize="9"
          fill={SCENE.metal}
        >
          {y === 3 ? '3+' : y}
        </text>
      ))}
      {[0, 1, 2, 3, 4, 5].map(x => (
        <text
          key={x}
          x={40 + x * cell + cell / 2}
          y={4 * cell + 18}
          textAnchor="middle"
          fontSize="9"
          fill={SCENE.metal}
        >
          {x === 5 ? '6+' : x + 1}
        </text>
      ))}
    </svg>
  )
}
