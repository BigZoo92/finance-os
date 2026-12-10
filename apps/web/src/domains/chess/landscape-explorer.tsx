/**
 * C-11 Tilt Landscape. Question: where in my sessions does my play sink below what my
 * rating predicts? 3D relief (lazy) or its 2D heat map, both from the terrain field,
 * which merges sessions into at most 72 columns so 1,221 games stay legible. The panel
 * leads with the deepest troughs (keyboard path) and opens a cell with its games.
 */
import { css } from '@finance-os/styled-system/css'
import { Link } from '@tanstack/react-router'
import { useMemo, useState } from 'react'
import type { ChessSpace } from './api'
import { Swatch } from './essentials'
import { performanceColor, SCENE } from './palette'
import { LazyTiltLandscape } from './scenes/loaders'
import { cellCaption, type TerrainCell, terrainField } from './scenes/models'
import { ChessStage } from './scenes/stage'
import { formatNumber } from './view-model'

type Landscape = ChessSpace['landscape']

const ROW_LABELS = ['1re partie', '2e', '3e', '4e', '5e', '6e et plus']
const MIN_TROUGH_GAMES = 3
const small = css({ textStyle: 'xs', color: 'muted.foreground' })
const legendRow = css({
  display: 'flex',
  flexWrap: 'wrap',
  gap: '4',
  alignItems: 'center',
  textStyle: 'xs',
  color: 'muted.foreground',
})
const pick = css({
  display: 'grid',
  gridTemplateColumns: '1fr auto',
  gap: '3',
  alignItems: 'center',
  w: 'full',
  minH: '11',
  px: '3',
  rounded: 'control',
  textAlign: 'left',
  textStyle: 'sm',
  borderWidth: '1px',
  borderColor: 'transparent',
  transitionProperty: 'background-color, transform',
  transitionDuration: 'fast',
  _hover: { bg: 'surface.2' },
  _active: { transform: 'scale(0.98)' },
  '&[aria-pressed=true]': { borderColor: 'domain.accent', bg: 'domain.accentMuted' },
})

const periodLabel = (cell: TerrainCell) =>
  cell.dates.from && cell.dates.to && cell.dates.from !== cell.dates.to
    ? `${cell.dates.from} au ${cell.dates.to}`
    : (cell.dates.from ?? `session ${cell.sessions.from + 1}`)

/** 2D map: one cell per (period, rank), fill = performance against expectation. */
function FieldMap({
  field,
  selected,
  onSelect,
}: {
  field: ReturnType<typeof terrainField>
  selected: TerrainCell | null
  onSelect: (cell: TerrainCell) => void
}) {
  const cell = Math.max(6, Math.min(22, 640 / field.cols))
  const left = 72
  const width = left + field.cols * cell
  const height = field.rows * 22 + 8
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className={css({ w: 'full', h: 'auto', rounded: 'surface' })}
      role="img"
      aria-label="Carte du tilt : périodes en colonnes, rang de la partie en lignes, couleur selon la performance par rapport au classement. Le panneau liste les creux."
    >
      <rect width={width} height={height} fill={SCENE.obsidian} />
      {ROW_LABELS.slice(0, field.rows).map((label, row) => (
        <text
          key={label}
          x={left - 8}
          y={4 + row * 22 + 15}
          textAnchor="end"
          fontSize="11"
          fill={SCENE.bone}
        >
          {label}
        </text>
      ))}
      {field.cells.map(c =>
        c.n === 0 ? null : (
          <rect
            key={`${c.col}-${c.row}`}
            x={left + c.col * cell + 1}
            y={4 + c.row * 22 + 1}
            width={cell - 2}
            height={20}
            rx="2"
            fill={c.performance === null ? SCENE.graphite : performanceColor(0.5 + c.performance)}
            stroke={selected === c ? SCENE.ivory : 'none'}
            strokeWidth="2"
            onClick={() => onSelect(c)}
            style={{ cursor: 'pointer' }}
          >
            <title>{`${periodLabel(c)}, ${ROW_LABELS[c.row] ?? ''} : ${cellCaption(c)}`}</title>
          </rect>
        )
      )}
    </svg>
  )
}

export function LandscapeExplorer({ landscape }: { landscape: Landscape }) {
  const field = useMemo(() => terrainField(landscape, 72), [landscape])
  const [selected, setSelected] = useState<TerrainCell | null>(null)
  const troughs = useMemo(
    () =>
      field.cells
        .filter(c => c.performance !== null && c.performance < 0 && c.n >= MIN_TROUGH_GAMES)
        .sort((a, b) => (a.performance ?? 0) - (b.performance ?? 0))
        .slice(0, 4),
    [field]
  )
  const [low, high] = field.accuracyRange
  const edgeDates = {
    from: landscape.sessions[0]?.date ?? null,
    to: landscape.sessions.at(-1)?.date ?? null,
  }
  const points = new Map(landscape.points.map(p => [p.gameId, p]))

  const legend = (
    <div className={legendRow}>
      <span>
        <Swatch color={SCENE.brass} /> Relief au dessus du laiton : mieux que le classement
      </span>
      <span
        className={css({ display: 'inline-flex', alignItems: 'center', gap: '2' })}
        title="Précision moyenne de la case"
      >
        Précision {formatNumber(low, 0)}
        <span
          aria-hidden="true"
          style={{
            width: 56,
            height: 10,
            borderRadius: 2,
            background: `linear-gradient(90deg, ${SCENE.brassDeep}, ${SCENE.brassPale})`,
          }}
        />
        {formatNumber(high, 0)}
      </span>
      <span>
        <Swatch color={SCENE.ember} /> Chute de précision
      </span>
    </div>
  )

  return (
    <div
      className={css({
        display: 'grid',
        gridTemplateColumns: { base: '1fr', lg: 'minmax(0, 1fr) 18rem' },
        gap: '6',
        alignItems: 'start',
      })}
    >
      <ChessStage
        Scene={LazyTiltLandscape}
        props={{ field, rowLabels: ROW_LABELS, edgeDates, selected, onSelect: setSelected }}
        fallback={<FieldMap field={field} selected={selected} onSelect={setSelected} />}
        label="Paysage du tilt en relief"
        height={420}
        legend={legend}
      />
      <aside
        aria-label="Creux du paysage"
        className={css({ display: 'grid', gap: '3', alignContent: 'start' })}
      >
        <h3 className={css({ textStyle: 'sm', fontWeight: 'medium' })}>Plus forts creux</h3>
        {troughs.length === 0 ? (
          <p className={small}>Échantillon insuffisant.</p>
        ) : (
          <ul className={css({ display: 'grid', gap: '1' })}>
            {troughs.map(c => (
              <li key={`${c.col}-${c.row}`}>
                <button
                  type="button"
                  className={pick}
                  aria-pressed={selected === c}
                  onClick={() => setSelected(selected === c ? null : c)}
                >
                  <span>
                    {ROW_LABELS[c.row]}
                    <span
                      className={css(
                        { display: 'block' },
                        { textStyle: 'xs', color: 'muted.foreground' }
                      )}
                    >
                      {periodLabel(c)}
                    </span>
                  </span>
                  <span className={css({ fontFamily: 'mono', fontVariantNumeric: 'tabular-nums' })}>
                    {Math.round((c.performance ?? 0) * 100)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <section
          aria-live="polite"
          aria-label="Case sélectionnée"
          className={css({ display: 'grid', gap: '2' })}
        >
          {selected ? (
            <>
              <p className={css({ textStyle: 'sm' })}>
                {ROW_LABELS[selected.row]}, {periodLabel(selected)}
              </p>
              <p className={small}>{cellCaption(selected)}</p>
              <ul
                aria-label="Parties de la case"
                className={css({ display: 'flex', flexWrap: 'wrap', gap: '1' })}
              >
                {selected.gameIds.slice(0, 12).map(gameId => {
                  const game = points.get(gameId)
                  return (
                    <li key={gameId}>
                      <Link
                        to="/chess/parties/$gameId"
                        params={{ gameId }}
                        className={css({
                          display: 'inline-flex',
                          alignItems: 'center',
                          minH: '11',
                          px: '2',
                          fontFamily: 'mono',
                          textStyle: 'sm',
                          textDecoration: 'underline',
                          textUnderlineOffset: '3px',
                        })}
                      >
                        {game?.outcome === 'win' ? 'G' : game?.outcome === 'loss' ? 'P' : 'N'}{' '}
                        {gameId.replace(/^showcase-/, '#')}
                      </Link>
                    </li>
                  )
                })}
              </ul>
            </>
          ) : null}
        </section>
      </aside>
    </div>
  )
}
