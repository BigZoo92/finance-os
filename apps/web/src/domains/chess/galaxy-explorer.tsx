/**
 * C-09 Opening Universe. Question: which opening lines earn or cost me points?
 * 3D galaxy (lazy) or the 2D map, family shortcuts, search by name or moves, and the
 * selected position with its games. Level of detail lights the 420 most played
 * positions and turns the rest into dust, so a 1,221 game repertoire stays legible.
 */
import { css } from '@finance-os/styled-system/css'
import { SearchPixelIcon } from '@finance-os/ui/icons/pixel/search'
import { TimesPixelIcon } from '@finance-os/ui/icons/pixel/times'
import { Link } from '@tanstack/react-router'
import { type ReactNode, useId, useMemo, useState } from 'react'
import type { ChessOpenings } from './api'
import { Swatch } from './essentials'
import { SCENE } from './palette'
import { LazyOpeningGalaxy } from './scenes/loaders'
import { galaxyLayout, galaxyLod, searchGalaxy } from './scenes/models'
import { ChessStage } from './scenes/stage'
import { formatPercent } from './view-model'

const layout = css({
  display: 'grid',
  gridTemplateColumns: { base: '1fr', lg: 'minmax(0, 1fr) 20rem' },
  gap: '8',
  alignItems: 'start',
})
const field = css({
  display: 'flex',
  alignItems: 'center',
  gap: '2',
  minH: '11',
  px: '3',
  rounded: 'control',
  borderWidth: '1px',
  borderColor: 'border',
  bg: 'surface.1',
  color: 'muted.foreground',
  '&:focus-within': { borderColor: 'domain.accent' },
  '& input': {
    flex: '1',
    minW: '0',
    bg: 'transparent',
    color: 'foreground',
    fontSize: '16px',
    outline: 'none',
  },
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
  transitionProperty: 'background-color, transform',
  transitionDuration: 'fast',
  _hover: { bg: 'surface.2' },
  _active: { transform: 'scale(0.98)' },
  '&[aria-pressed=true]': { bg: 'domain.accentMuted' },
})
const familyChip = css({
  display: 'inline-flex',
  alignItems: 'center',
  minH: '11',
  px: '3',
  rounded: 'control',
  textStyle: 'sm',
  borderWidth: '1px',
  borderColor: 'border',
  transitionProperty: 'background-color, transform',
  transitionDuration: 'fast',
  _hover: { bg: 'surface.2' },
  _active: { transform: 'scale(0.97)' },
  '&[aria-pressed=true]': {
    bg: 'domain.accent',
    color: 'domain.accentForeground',
    borderColor: 'domain.accent',
  },
})
const small = css({ textStyle: 'xs', color: 'muted.foreground' })

export function GalaxyExplorer({ data, fallback }: { data: ChessOpenings; fallback: ReactNode }) {
  const searchId = useId()
  const [query, setQuery] = useState('')
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const galaxy = useMemo(() => galaxyLayout(data.nodes, data.edges), [data.nodes, data.edges])
  const lod = useMemo(() => {
    const { lit, dust } = galaxyLod(galaxy.nodes)
    const keep = new Set(lit.map(n => n.key))
    const byKey = new Map(galaxy.nodes.map(n => [n.key, n]))
    const edges = data.edges.flatMap(edge => {
      const from = byKey.get(edge.from)
      const to = byKey.get(edge.to)
      return from && to && keep.has(edge.from) && keep.has(edge.to)
        ? [
            {
              from: from.position,
              to: to.position,
              transposition: to.isTransposition,
              games: edge.games,
            },
          ]
        : []
    })
    return { lit, dust, edges }
  }, [galaxy.nodes, data.edges])
  const results = useMemo(() => searchGalaxy(galaxy.nodes, query), [galaxy.nodes, query])
  const highlighted = useMemo(() => results.map(r => r.key), [results])
  const selected = galaxy.nodes.find(n => n.key === selectedKey) ?? null
  const parents = selected ? data.edges.filter(e => e.to === selected.key) : []

  const legend = (
    <p
      className={css({
        display: 'flex',
        flexWrap: 'wrap',
        gap: '4',
        alignItems: 'center',
        textStyle: 'xs',
        color: 'muted.foreground',
      })}
    >
      <span>
        <Swatch color={SCENE.slate} />
        Score bas
        <Swatch color={SCENE.metal} />
        50 %
        <Swatch color={SCENE.brass} />
        Score haut
      </span>
      <span>Taille : parties</span>
      <span>
        <Swatch color={SCENE.brass} shape="line" />
        Transposition
      </span>
      {lod.dust.length > 0 ? <span>{lod.dust.length} positions rares en poussière</span> : null}
    </p>
  )

  return (
    <div className={layout}>
      <ChessStage
        Scene={LazyOpeningGalaxy}
        props={{
          nodes: lod.lit,
          dust: lod.dust,
          edges: lod.edges,
          clusters: galaxy.clusters,
          selectedKey,
          highlighted,
          onSelect: setSelectedKey,
        }}
        fallback={fallback}
        label="Galaxie des ouvertures"
        height={480}
        legend={legend}
      />
      <aside className={css({ display: 'grid', gap: '4', alignContent: 'start' })}>
        <label htmlFor={searchId} className={field}>
          <SearchPixelIcon size={20} />
          <span className={css({ srOnly: true })}>Rechercher une ouverture ou des coups</span>
          <input
            id={searchId}
            type="search"
            value={query}
            placeholder="Caro-Kann, Nf3 d5"
            autoComplete="off"
            onChange={event => setQuery(event.target.value)}
          />
        </label>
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
        ) : (
          <div
            role="group"
            aria-label="Familles"
            className={css({ display: 'flex', flexWrap: 'wrap', gap: '2' })}
          >
            {galaxy.clusters.slice(0, 10).map(cluster => {
              // A family jumps to its most played position after the first move.
              const entry = galaxy.nodes
                .filter(n => n.family === cluster.family && n.depth > 0)
                .sort((a, b) => b.games - a.games || a.depth - b.depth)[0]
              return entry ? (
                <button
                  key={cluster.family}
                  type="button"
                  className={familyChip}
                  aria-pressed={entry.key === selectedKey}
                  onClick={() => setSelectedKey(entry.key === selectedKey ? null : entry.key)}
                >
                  {cluster.family}
                </button>
              ) : null
            })}
          </div>
        )}
        <section
          aria-live="polite"
          aria-label="Position sélectionnée"
          className={css({ display: 'grid', gap: '2' })}
        >
          {selected ? (
            <>
              <div
                className={css({
                  display: 'flex',
                  justifyContent: 'space-between',
                  gap: '2',
                  alignItems: 'start',
                })}
              >
                <span className={css({ fontSize: 'xl', lineHeight: '1.2' })}>
                  {selected.opening}
                </span>
                <button
                  type="button"
                  aria-label="Fermer la position"
                  onClick={() => setSelectedKey(null)}
                  className={css({
                    display: 'inline-grid',
                    placeItems: 'center',
                    boxSize: '11',
                    flexShrink: '0',
                    rounded: 'control',
                    color: 'muted.foreground',
                    _hover: { color: 'foreground', bg: 'surface.2' },
                  })}
                >
                  <TimesPixelIcon size={20} />
                </button>
              </div>
              <span className={css({ fontFamily: 'mono', textStyle: 'sm' })}>
                {selected.line || 'Position initiale'}
              </span>
              <span className={css({ fontFamily: 'mono', fontSize: '3xl', lineHeight: '1' })}>
                {formatPercent(selected.playerScore)}
                <span
                  className={css({
                    textStyle: 'sm',
                    color: 'muted.foreground',
                    ml: '2',
                    fontFamily: 'sans',
                  })}
                >
                  sur {selected.games} parties
                  {selected.isTransposition ? `, ${parents.length} chemins` : ''}
                </span>
              </span>
              <ul
                className={css({
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '1',
                  fontFamily: 'mono',
                  textStyle: 'sm',
                })}
                aria-label="Parties de la position"
              >
                {selected.gameIds.slice(0, 12).map(gameId => (
                  <li key={gameId}>
                    <Link
                      to="/chess/parties/$gameId"
                      params={{ gameId }}
                      className={css({
                        display: 'inline-flex',
                        minH: '11',
                        px: '1',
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
            </>
          ) : null}
        </section>
      </aside>
    </div>
  )
}
