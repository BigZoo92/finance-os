import { css, cx } from '@finance-os/styled-system/css'
import { Button } from '@finance-os/ui/components'
import type { ReactNode } from 'react'
import { Disclosure, InsufficientSample, MIN_SAMPLE } from './essentials'
import { SCENE } from './palette'
import {
  boardFromFen,
  curvePath,
  type CurvePoint,
  describePosition,
  glyph,
  normalize,
} from './view-model'

const statRoot = css({ display: 'grid', gap: '1', minW: '0' })
const statLabel = css({ textStyle: 'microLabel', color: 'muted.foreground' })
const statValue = css({
  fontFamily: 'mono',
  fontVariantNumeric: 'tabular-nums',
  fontSize: '2xl',
  lineHeight: '1.1',
  color: 'foreground',
})
const statHint = css({ textStyle: 'xs', color: 'muted.foreground' })

/** A single instrument reading: label, value, sample size. */
export function Reading({
  label,
  value,
  hint,
}: {
  label: string
  value: ReactNode
  hint?: ReactNode
}) {
  return (
    <div className={statRoot}>
      <span className={statLabel}>{label}</span>
      <span className={statValue}>{value}</span>
      {hint === undefined ? null : <span className={statHint}>{hint}</span>}
    </div>
  )
}

export const readingsRow = css({
  display: 'grid',
  gridTemplateColumns: { base: 'repeat(2, minmax(0, 1fr))', md: 'repeat(4, minmax(0, 1fr))' },
  gap: '6',
  py: '4',
  borderYWidth: '1px',
  borderColor: 'border/60',
})

const sectionRoot = css({
  display: 'grid',
  gap: '3',
  py: '6',
  borderTopWidth: '1px',
  borderColor: 'border/40',
})
const sectionTitle = css({ textStyle: 'eyebrow', color: 'muted.foreground' })
const sectionNote = css({ textStyle: 'xs', color: 'muted.foreground', maxW: '72ch' })

/** Editorial section: thin rule, small caps title, optional method note. */
export function LabSection({
  title,
  note,
  caption,
  children,
  id,
}: {
  title: string
  /** Method detail, behind « Méthode ». */
  note?: string
  /** A provenance or honesty statement that must stay on screen. */
  caption?: string
  children: ReactNode
  id?: string
}) {
  return (
    <section className={sectionRoot} aria-labelledby={id ? `${id}-title` : undefined}>
      <h2 id={id ? `${id}-title` : undefined} className={sectionTitle}>
        {title}
      </h2>
      {children}
      {caption ? <p className={sectionNote}>{caption}</p> : null}
      {note ? (
        <Disclosure summary="Méthode">
          <p className={sectionNote}>{note}</p>
        </Disclosure>
      ) : null}
    </section>
  )
}

const stateBox = css({
  py: '10',
  display: 'grid',
  gap: '3',
  justifyItems: 'start',
  color: 'muted.foreground',
  textStyle: 'sm',
})
const skeleton = css({
  h: '40',
  rounded: 'surface',
  bg: 'surface.2',
  animation: 'pulse 1.6s ease-in-out infinite',
  _motionReduce: { animation: 'none' },
})

export function LoadingState() {
  return <div className={skeleton} role="status" aria-label="Chargement" />
}

export function ErrorState({ onRetry }: { onRetry: () => void }) {
  return (
    <div className={stateBox} role="alert">
      <span>Données indisponibles pour le moment.</span>
      <Button variant="outline" size="sm" onClick={onRetry}>
        Réessayer
      </Button>
    </div>
  )
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <div className={stateBox}>{children}</div>
}

const barRow = css({
  display: 'grid',
  gridTemplateColumns: 'minmax(7rem, 11rem) 1fr auto',
  alignItems: 'center',
  gap: '3',
  textStyle: 'sm',
})
const barTrack = css({ h: '2', bg: 'surface.2', rounded: 'full', overflow: 'hidden' })
const barFill = css({
  h: 'full',
  bg: 'domain.accent',
  rounded: 'full',
  transformOrigin: 'left',
  transitionProperty: 'transform',
  transitionDuration: 'normal',
  _motionReduce: { transition: 'none' },
})
const barValue = css({
  fontFamily: 'mono',
  fontVariantNumeric: 'tabular-nums',
  color: 'foreground',
  minW: '16',
  textAlign: 'right',
})

/** Horizontal bars with explicit values (the values are the accessible content). */
export function Bars({
  rows,
}: {
  rows: readonly {
    label: string
    value: number | null
    display: string
    hint?: string
    /** Sample size: below MIN_SAMPLE the bar is withheld and the row says so. */
    n?: number
  }[]
}) {
  const sized = rows.map(row =>
    row.n !== undefined && row.n < MIN_SAMPLE
      ? { ...row, value: null, small: true }
      : { ...row, small: false }
  )
  const max = Math.max(0, ...sized.map(r => r.value ?? 0))
  return (
    <ul className={css({ display: 'grid', gap: '2' })}>
      {sized.map(row => (
        <li
          key={row.label}
          className={barRow}
          title={row.n === undefined ? undefined : `n ${row.n}`}
        >
          <span>
            {row.label}
            {row.hint ? (
              <span className={css({ color: 'muted.foreground', ml: '2', textStyle: 'xs' })}>
                {row.hint}
              </span>
            ) : null}
          </span>
          <span className={barTrack} aria-hidden="true">
            <span
              className={barFill}
              style={{
                display: 'block',
                width: '100%',
                transform: `scaleX(${max === 0 || row.value === null ? 0 : row.value / max})`,
              }}
            />
          </span>
          <span className={barValue}>{row.small ? <InsufficientSample /> : row.display}</span>
        </li>
      ))}
    </ul>
  )
}

/** Evaluation curve (player perspective) with clickable plies for keyboard and pointer. */
export function EvalCurve({
  points,
  selectedPly,
  onSelect,
  markers = [],
  label,
  percentAxis = false,
}: {
  points: readonly CurvePoint[]
  selectedPly?: number
  onSelect?: (ply: number) => void
  markers?: readonly number[]
  label: string
  /** Label the y axis 0, 50 and 100 % (only for an expected score curve). */
  percentAxis?: boolean
}) {
  const width = 640
  const height = 140
  const maxPly = Math.max(1, ...points.map(p => p.ply))
  const x = (ply: number) => (ply / maxPly) * width
  return (
    <figure className={css({ display: 'grid', gap: '2' })}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={label}
        className={css({ w: 'full', h: 'auto', bg: 'surface.1', rounded: 'surface' })}
      >
        <line
          x1="0"
          x2={width}
          y1={height / 2}
          y2={height / 2}
          className={css({ stroke: 'border' })}
          strokeDasharray="2 6"
        />
        {/* Expected score axis: the curve is the player's chance, 0 to 100 %. */}
        {(percentAxis
          ? [
              ['100 %', 12],
              ['50 %', height / 2 + 4],
              ['0 %', height - 4],
            ]
          : []
        ).map(([text, y]) => (
          <text key={text} x="4" y={y} fontSize="11" className={css({ fill: 'muted.foreground' })}>
            {text}
          </text>
        ))}
        <path
          d={curvePath(points, width, height)}
          fill="none"
          className={css({ stroke: 'domain.accent' })}
          strokeWidth="2"
        />
        {markers.map(ply => (
          <circle
            key={ply}
            cx={x(ply)}
            cy={height - 6}
            r="3"
            className={css({ fill: 'negative' })}
          />
        ))}
        {selectedPly === undefined ? null : (
          <line
            x1={x(selectedPly)}
            x2={x(selectedPly)}
            y1="0"
            y2={height}
            className={css({ stroke: 'domain.accent' })}
          />
        )}
        {onSelect
          ? points.map(point => (
              <rect
                key={point.ply}
                x={x(point.ply) - width / maxPly / 2}
                y="0"
                width={width / maxPly}
                height={height}
                fill="transparent"
                onClick={() => onSelect(point.ply)}
              />
            ))
          : null}
      </svg>
    </figure>
  )
}

/** Board tones: warm bone and a brass tinted walnut, readable under both pieces. */
const BOARD_LIGHT = '#e6dcc6'
const BOARD_DARK = '#8a7350'

/** SVG board from a FEN: obsidian and ivory scene material, described for screen readers. */
export function Board({
  fen,
  flipped = false,
  highlight = [],
  size = 320,
  label,
}: {
  fen: string
  flipped?: boolean
  highlight?: readonly string[]
  size?: number
  label?: string
}) {
  const squares = boardFromFen(fen, flipped)
  const cell = size / 8
  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      width="100%"
      role="img"
      aria-label={label ?? describePosition(fen)}
      className={css({ maxW: '96', h: 'auto', rounded: 'md' })}
    >
      {squares.map((square, index) => {
        const col = index % 8
        const row = Math.floor(index / 8)
        const lit = highlight.includes(square.square)
        return (
          <g key={square.square}>
            <rect
              x={col * cell}
              y={row * cell}
              width={cell}
              height={cell}
              fill={square.dark ? BOARD_DARK : BOARD_LIGHT}
            />
            {lit ? (
              <rect
                x={col * cell}
                y={row * cell}
                width={cell}
                height={cell}
                fill={SCENE.brass}
                opacity="0.45"
              />
            ) : null}
            {/* Coordinates on the edge squares, in the opposite square tone. */}
            {col === 0 ? (
              <text
                x={2}
                y={row * cell + cell * 0.24}
                fontSize={cell * 0.18}
                fill={square.dark ? BOARD_LIGHT : BOARD_DARK}
              >
                {square.square.slice(1)}
              </text>
            ) : null}
            {row === 7 ? (
              <text
                x={col * cell + cell - 2}
                y={size - 3}
                textAnchor="end"
                fontSize={cell * 0.18}
                fill={square.dark ? BOARD_LIGHT : BOARD_DARK}
              >
                {square.square.slice(0, 1)}
              </text>
            ) : null}
            {square.piece ? (
              // Filled glyphs for both sides (the outline set reads hollow at small
              // sizes), U+FE0E forces text presentation so no platform draws an emoji.
              <text
                x={col * cell + cell / 2}
                y={row * cell + cell * 0.8}
                textAnchor="middle"
                fontSize={cell * 0.86}
                fill={square.piece === square.piece.toUpperCase() ? SCENE.ivory : SCENE.obsidian}
                stroke={square.piece === square.piece.toUpperCase() ? SCENE.obsidian : SCENE.bone}
                strokeWidth={cell * 0.02}
                paintOrder="stroke"
              >
                {`${glyph(square.piece.toLowerCase())}︎`}
              </text>
            ) : null}
          </g>
        )
      })}
    </svg>
  )
}

/** 8x8 heat map (index 0 = a1). Values are listed for assistive technology. */
export function HeatBoard({ values, label }: { values: readonly number[]; label: string }) {
  const scaled = normalize(values)
  const cell = 40
  const top = values
    .map((value, index) => ({
      value,
      square: `${'abcdefgh'[index % 8]}${Math.floor(index / 8) + 1}`,
    }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 5)
  return (
    <figure className={css({ display: 'grid', gap: '2' })}>
      <svg
        viewBox="0 0 320 320"
        role="img"
        aria-label={`${label}. Cases les plus visitées : ${top.map(t => `${t.square} (${t.value})`).join(', ')}`}
        className={css({ w: 'full', maxW: '80', h: 'auto' })}
      >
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
      </svg>
    </figure>
  )
}

export const chips = css({ display: 'flex', flexWrap: 'wrap', gap: '2' })
export const chip = cx(
  css({
    display: 'inline-flex',
    alignItems: 'center',
    minH: '11',
    px: '3',
    rounded: 'control',
    borderWidth: '1px',
    borderColor: 'border',
    textStyle: 'sm',
    color: 'muted.foreground',
    _hover: { color: 'foreground', borderColor: 'foreground/40' },
    '&[data-status=active]': {
      color: 'domain.accentForeground',
      bg: 'domain.accent',
      borderColor: 'domain.accent',
    },
  })
)

export const tableClass = css({
  w: 'full',
  textStyle: 'sm',
  borderCollapse: 'collapse',
  '& th': {
    textAlign: 'left',
    textStyle: 'microLabel',
    color: 'muted.foreground',
    py: '2',
    borderBottomWidth: '1px',
    borderColor: 'border',
  },
  '& td': { py: '2', borderBottomWidth: '1px', borderColor: 'border/40', verticalAlign: 'top' },
  '& td[data-num]': { fontFamily: 'mono', fontVariantNumeric: 'tabular-nums', textAlign: 'right' },
  '& th[data-num]': { textAlign: 'right' },
  // Column gap: adjacent cells never touch.
  '& th:not(:last-child), &:not([data-stack]) td:not(:last-child)': { pr: '4' },
  // `data-stack` tables become one labelled block per row below `sm` (each cell needs
  // `data-label`), so narrow screens never overflow nor run cells together.
  '&[data-stack]': { display: { base: 'block', sm: 'table' } },
  '&[data-stack] thead': { display: { base: 'none', sm: 'table-header-group' } },
  '&[data-stack] tbody': { display: { base: 'block', sm: 'table-row-group' } },
  '&[data-stack] tr': {
    display: { base: 'grid', sm: 'table-row' },
    gap: '1',
    py: { base: '3', sm: '0' },
    borderBottomWidth: { base: '1px', sm: '0' },
    borderColor: 'border/40',
  },
  '&[data-stack] td': {
    display: { base: 'flex', sm: 'table-cell' },
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: '4',
    minW: '0',
    py: { base: '0', sm: '2' },
    pr: { base: '0', sm: '4' },
    textAlign: { base: 'right', sm: 'left' },
    overflowWrap: 'anywhere',
    borderBottomWidth: { base: '0', sm: '1px' },
  },
  '&[data-stack] td:last-child': { pr: '0' },
  '&[data-stack] td[data-num]': { textAlign: 'right' },
  '&[data-stack] td::before': {
    content: { base: 'attr(data-label)', sm: 'none' },
    flexShrink: '0',
    textAlign: 'left',
    textStyle: 'microLabel',
    color: 'muted.foreground',
  },
})
