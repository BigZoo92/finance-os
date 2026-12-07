/**
 * C-11 Tilt Landscape: 3D terrain (lazy) or its 2D map, both built from the
 * session landscape. Picking a game (terrain, map cell or the session list)
 * opens its session and games.
 */
import { css } from '@finance-os/styled-system/css'
import { Link } from '@tanstack/react-router'
import { useId, useMemo, useState } from 'react'
import type { ChessSpace } from './api'
import { qualityColor, SCENE } from './palette'
import { LazyTiltLandscape } from './scenes/loaders'
import { landscapeModel } from './scenes/models'
import { ChessStage } from './scenes/stage'
import { OUTCOME_LABELS } from './search'
import { formatNumber, formatSigned } from './view-model'

type Landscape = ChessSpace['landscape']

const small = css({ textStyle: 'xs', color: 'muted.foreground' })
const select = css({
  minH: '11',
  px: '3',
  rounded: 'control',
  borderWidth: '1px',
  borderColor: 'border',
  bg: 'surface.1',
  color: 'foreground',
  textStyle: 'sm',
  w: 'full',
})

/** 2D map: one cell per game (x session, y rank), fill = accuracy, tick = performance, ember = fault. */
function LandscapeMap({
  landscape,
  selected,
  onSelect,
}: {
  landscape: Landscape
  selected: string | null
  onSelect: (gameId: string) => void
}) {
  const model = landscapeModel(landscape)
  const cell = 22
  const rows = Math.max(1, ...landscape.points.map(p => p.indexInSession + 1))
  const width = landscape.sessions.length * cell + 30
  const height = rows * cell * 2 + 20
  const [low, high] = model.accuracyRange
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className={css({ w: 'full', h: 'auto', rounded: 'surface' })}
      role="img"
      aria-label="Carte 2D du paysage : sessions en colonnes, rang dans la session en lignes. Teinte selon la précision, trait vertical selon la performance ajustée."
    >
      <rect width={width} height={height} fill={SCENE.obsidian} />
      {landscape.points.map(point => {
        const x = 24 + point.sessionIndex * cell
        const y = 10 + point.indexInSession * cell * 2 + cell / 2
        const t = point.accuracy === null ? null : (point.accuracy - low) / (high - low || 1)
        const tick = (point.performance ?? 0) * cell * 0.9
        return (
          <g
            key={point.gameId}
            onClick={() => onSelect(point.gameId)}
            style={{ cursor: 'pointer' }}
          >
            <rect
              x={x}
              y={y - cell / 2}
              width={cell - 3}
              height={cell - 3}
              rx="2"
              fill={qualityColor(t)}
              stroke={point.gameId === selected ? SCENE.brass : 'none'}
              strokeWidth="2"
            />
            {point.performance === null ? null : (
              <line
                x1={x + (cell - 3) / 2}
                x2={x + (cell - 3) / 2}
                y1={y + cell / 2}
                y2={y + cell / 2 + Math.abs(tick)}
                stroke={tick >= 0 ? SCENE.ivory : SCENE.slate}
                strokeWidth="2"
              />
            )}
            {point.drop === null ? null : (
              <line
                x1={x - 1}
                x2={x + cell - 2}
                y1={y - cell / 2 - 3}
                y2={y - cell / 2 - 3}
                stroke={SCENE.ember}
                strokeWidth="2.5"
              />
            )}
          </g>
        )
      })}
    </svg>
  )
}

export function LandscapeExplorer({ landscape }: { landscape: Landscape }) {
  const sessionId = useId()
  const model = useMemo(() => landscapeModel(landscape), [landscape])
  const [selectedGameId, setSelectedGameId] = useState<string | null>(null)
  const point = landscape.points.find(p => p.gameId === selectedGameId) ?? null
  const sessionIndex = point?.sessionIndex ?? null
  const session = sessionIndex === null ? null : landscape.sessions[sessionIndex]
  const sessionGames = landscape.points.filter(p => p.sessionIndex === sessionIndex)
  const [low, high] = model.accuracyRange

  return (
    <div
      className={css({
        display: 'grid',
        gridTemplateColumns: { base: '1fr', lg: 'minmax(0, 1fr) 18rem' },
        gap: '6',
        alignItems: 'start',
      })}
    >
      <div className={css({ display: 'grid', gap: '3', minW: '0' })}>
        <ChessStage
          Scene={LazyTiltLandscape}
          props={{
            columns: model.columns,
            faults: model.faults,
            size: model.size,
            selectedGameId,
            onSelect: setSelectedGameId,
          }}
          fallback={
            <LandscapeMap
              landscape={landscape}
              selected={selectedGameId}
              onSelect={setSelectedGameId}
            />
          }
          label="Paysage du tilt en relief"
          height={400}
        />
        <ul className={css({ display: 'flex', flexWrap: 'wrap', gap: '4' })}>
          <li className={small}>
            Colonnes : sessions dans l’ordre, profondeur : rang de la partie dans la session
          </li>
          <li className={small}>
            Hauteur : score moins score attendu par l’écart Elo (niveau de la mer : attendu)
          </li>
          <li className={small}>
            Teinte : précision, de {formatNumber(low, 0)} (bronze) à {formatNumber(high, 0)} (laiton
            clair)
          </li>
          <li className={small}>
            Faille cuivre : baisse de précision d’au moins {formatNumber(landscape.faultDrop, 1)}{' '}
            points dans la session
          </li>
        </ul>
      </div>
      <aside
        aria-live="polite"
        aria-label="Session sélectionnée"
        className={css({ display: 'grid', gap: '3', alignContent: 'start' })}
      >
        <label htmlFor={sessionId} className={small}>
          Choisir une session
        </label>
        <select
          id={sessionId}
          className={select}
          value={sessionIndex === null ? '' : String(sessionIndex)}
          onChange={event => {
            const first = landscape.points.find(p => p.sessionIndex === Number(event.target.value))
            setSelectedGameId(first?.gameId ?? null)
          }}
        >
          <option value="">Aucune</option>
          {landscape.sessions.map(s => (
            <option key={s.id} value={s.index}>
              Session {s.index + 1}, {s.date ?? 'date n.d.'} ({s.games})
            </option>
          ))}
        </select>
        {session && point ? (
          <>
            <span className={css({ textStyle: 'eyebrow', color: 'muted.foreground' })}>
              Session {session.index + 1}, {session.date ?? 'date n.d.'}
            </span>
            <ol className={css({ display: 'grid', gap: '1' })}>
              {sessionGames.map(game => (
                <li
                  key={game.gameId}
                  className={css({
                    display: 'grid',
                    gridTemplateColumns: 'auto 1fr',
                    gap: '2',
                    alignItems: 'center',
                  })}
                >
                  <button
                    type="button"
                    aria-pressed={game.gameId === selectedGameId}
                    onClick={() => setSelectedGameId(game.gameId)}
                    className={css({
                      minH: '11',
                      minW: '11',
                      rounded: 'control',
                      borderWidth: '1px',
                      borderColor: 'border',
                      fontFamily: 'mono',
                      textStyle: 'sm',
                      '&[aria-pressed=true]': {
                        bg: 'domain.accent',
                        color: 'domain.accentForeground',
                      },
                    })}
                  >
                    {game.indexInSession + 1}
                  </button>
                  <span className={css({ textStyle: 'sm' })}>
                    <Link
                      to="/chess/parties/$gameId"
                      params={{ gameId: game.gameId }}
                      className={css({ textDecoration: 'underline', textUnderlineOffset: '3px' })}
                    >
                      {OUTCOME_LABELS[game.outcome] ?? game.outcome}
                    </Link>
                    <span className={small}>
                      {' '}
                      précision {formatNumber(game.accuracy, 1)}, perf.{' '}
                      {formatSigned(game.performance === null ? null : game.performance * 100, 0)}
                      {game.drop === null ? '' : `, faille ${formatNumber(game.drop, 1)}`}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
          </>
        ) : (
          <p className={small}>
            Choisissez une colonne du relief ou une session pour lister ses parties.
          </p>
        )}
      </aside>
    </div>
  )
}
