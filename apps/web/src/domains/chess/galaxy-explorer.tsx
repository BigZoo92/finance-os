/**
 * C-09 Opening Universe: 3D galaxy (lazy) or the 2D map, search by opening name,
 * family or moves, and the selected position with its games.
 */
import { css } from '@finance-os/styled-system/css'
import { Button } from '@finance-os/ui/components'
import { Link } from '@tanstack/react-router'
import { type ReactNode, useId, useMemo, useState } from 'react'
import type { ChessOpenings } from './api'
import { SCENE } from './palette'
import { LazyOpeningGalaxy } from './scenes/loaders'
import { galaxyLayout, searchGalaxy } from './scenes/models'
import { ChessStage } from './scenes/stage'
import { formatPercent } from './view-model'

const layout = css({
  display: 'grid',
  gridTemplateColumns: { base: '1fr', lg: 'minmax(0, 1fr) 20rem' },
  gap: '8',
  py: '6',
  alignItems: 'start',
})
const input = css({
  w: 'full',
  minH: '11',
  px: '3',
  rounded: 'control',
  borderWidth: '1px',
  borderColor: 'border',
  bg: 'surface.1',
  color: 'foreground',
  textStyle: 'sm',
})
const result = css({
  display: 'grid',
  w: 'full',
  textAlign: 'left',
  gap: '0.5',
  minH: '11',
  px: '3',
  py: '2',
  rounded: 'control',
  textStyle: 'sm',
  _hover: { bg: 'surface.2' },
  '&[aria-pressed=true]': { bg: 'domain.accentMuted' },
})
const small = css({ textStyle: 'xs', color: 'muted.foreground' })
const swatch = css({
  display: 'inline-block',
  w: '3',
  h: '3',
  rounded: 'full',
  mr: '1',
  verticalAlign: 'middle',
})

export function GalaxyExplorer({ data, fallback }: { data: ChessOpenings; fallback: ReactNode }) {
  const searchId = useId()
  const [query, setQuery] = useState('')
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const galaxy = useMemo(() => galaxyLayout(data.nodes, data.edges), [data.nodes, data.edges])
  const results = useMemo(() => searchGalaxy(galaxy.nodes, query), [galaxy.nodes, query])
  const highlighted = useMemo(() => results.map(r => r.key), [results])
  const selected = galaxy.nodes.find(n => n.key === selectedKey) ?? null
  const parents = selected ? data.edges.filter(e => e.to === selected.key) : []

  return (
    <div className={layout}>
      <div className={css({ display: 'grid', gap: '3', minW: '0' })}>
        <ChessStage
          Scene={LazyOpeningGalaxy}
          props={{
            nodes: galaxy.nodes,
            edges: galaxy.edges,
            selectedKey,
            highlighted,
            onSelect: setSelectedKey,
          }}
          fallback={fallback}
          label="Galaxie des ouvertures"
          height={460}
        />
        <ul
          className={css({
            display: 'flex',
            flexWrap: 'wrap',
            gap: '4',
            textStyle: 'xs',
            color: 'muted.foreground',
          })}
        >
          <li>
            <span className={swatch} style={{ background: SCENE.slate }} />
            Score bas
            <span className={swatch} style={{ background: SCENE.metal, marginLeft: 8 }} />
            50 %
            <span className={swatch} style={{ background: SCENE.brass, marginLeft: 8 }} />
            Score haut
          </li>
          <li>Taille : nombre de parties</li>
          <li>Bras : famille d’ouverture, distance au centre selon le demi-coup</li>
          <li>Trait de laiton : transposition (position atteinte par plusieurs chemins)</li>
        </ul>
      </div>
      <aside className={css({ display: 'grid', gap: '4', alignContent: 'start' })}>
        <div
          role="group"
          aria-label="Familles"
          className={css({ display: 'flex', flexWrap: 'wrap', gap: '1' })}
        >
          {galaxy.clusters.map(cluster => {
            // A family jumps to its most played position after the first move.
            const entry = galaxy.nodes
              .filter(n => n.family === cluster.family && n.depth > 0)
              .sort((a, b) => b.games - a.games || a.depth - b.depth)[0]
            return entry ? (
              <button
                key={cluster.family}
                type="button"
                className={result}
                style={{ display: 'inline-grid', width: 'auto' }}
                aria-pressed={entry.key === selectedKey}
                onClick={() => setSelectedKey(entry.key)}
              >
                {cluster.family}
              </button>
            ) : null
          })}
        </div>
        <div className={css({ display: 'grid', gap: '1' })}>
          <label htmlFor={searchId} className={small}>
            Rechercher une ouverture, une famille ou des coups
          </label>
          <input
            id={searchId}
            className={input}
            type="search"
            value={query}
            placeholder="Caro-Kann, Nf3 d5"
            onChange={event => setQuery(event.target.value)}
          />
          {query.trim().length >= 2 ? (
            <ul aria-label="Résultats" className={css({ display: 'grid', gap: '1' })}>
              {results.length === 0 ? <li className={small}>Aucune position trouvée.</li> : null}
              {results.map(node => (
                <li key={node.key}>
                  <button
                    type="button"
                    className={result}
                    aria-pressed={node.key === selectedKey}
                    onClick={() => setSelectedKey(node.key)}
                  >
                    <span>{node.opening ?? node.family}</span>
                    <span
                      className={css({
                        fontFamily: 'mono',
                        textStyle: 'xs',
                        color: 'muted.foreground',
                      })}
                    >
                      {node.line} ({node.games})
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        <section
          aria-live="polite"
          aria-label="Position sélectionnée"
          className={css({
            display: 'grid',
            gap: '2',
            borderTopWidth: '1px',
            borderColor: 'border/60',
            pt: '4',
          })}
        >
          {selected ? (
            <>
              <span className={css({ textStyle: 'eyebrow', color: 'muted.foreground' })}>
                {selected.family}
              </span>
              <span className={css({ fontSize: 'xl' })}>{selected.opening}</span>
              <span className={css({ fontFamily: 'mono', textStyle: 'sm' })}>
                {selected.line || 'Position initiale'}
              </span>
              <span className={small}>
                {selected.games} parties, score {formatPercent(selected.playerScore)}
                {selected.isTransposition ? `, transposition (${parents.length} chemins)` : ''}
              </span>
              <ul
                className={css({
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '2',
                  fontFamily: 'mono',
                  textStyle: 'sm',
                })}
                aria-label="Parties de la position"
              >
                {selected.gameIds.slice(0, 24).map(gameId => (
                  <li key={gameId}>
                    <Link
                      to="/chess/parties/$gameId"
                      params={{ gameId }}
                      className={css({
                        display: 'inline-flex',
                        minH: '11',
                        alignItems: 'center',
                        textDecoration: 'underline',
                        textUnderlineOffset: '3px',
                      })}
                    >
                      {gameId.replace(/^showcase-/, '#')}
                    </Link>
                  </li>
                ))}
              </ul>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setSelectedKey(null)}
              >
                Retour au répertoire
              </Button>
            </>
          ) : (
            <p className={small}>
              Choisissez une position dans la galaxie ou par la recherche pour lister ses parties.
            </p>
          )}
        </section>
      </aside>
    </div>
  )
}
