/**
 * C-07 DNA explorer: 3D sculpture (lazy) or its 2D alternative, a time scrubber
 * over monthly windows, a comparison ghost, a visible mapping legend and the
 * selected facet's metric, formula, n and evidence games.
 */
import { css } from '@finance-os/styled-system/css'
import { Link } from '@tanstack/react-router'
import { useId, useMemo, useState } from 'react'
import type { ChessIdentity } from './api'
import { LabSection } from './components'
import { SCENE } from './palette'
import { LazyDnaSculpture } from './scenes/loaders'
import { dnaFacets, monthLabel } from './scenes/models'
import { ChessStage } from './scenes/stage'
import { DnaSculpture } from './sculpture'
import { formatNumber, formatSigned } from './view-model'

const layout = css({
  display: 'grid',
  gridTemplateColumns: { base: '1fr', lg: 'minmax(0, 1fr) 20rem' },
  gap: '8',
  py: '6',
  alignItems: 'start',
})
const controls = css({
  display: 'grid',
  gridTemplateColumns: { base: '1fr', md: '1fr auto' },
  gap: '4',
  alignItems: 'end',
})
const field = css({ display: 'grid', gap: '1', textStyle: 'xs', color: 'muted.foreground' })
const select = css({
  minH: '11',
  px: '3',
  rounded: 'control',
  borderWidth: '1px',
  borderColor: 'border',
  bg: 'surface.1',
  color: 'foreground',
  textStyle: 'sm',
})
const legend = css({
  display: 'grid',
  gridTemplateColumns: { base: '1fr', sm: 'repeat(2, minmax(0, 1fr))' },
  gap: '1',
  textStyle: 'xs',
  color: 'muted.foreground',
})
const facetList = css({ display: 'flex', flexWrap: 'wrap', gap: '1' })
const facetButton = css({
  minH: '11',
  px: '3',
  rounded: 'control',
  borderWidth: '1px',
  borderColor: 'border',
  textStyle: 'sm',
  fontFamily: 'mono',
  color: 'muted.foreground',
  _hover: { color: 'foreground' },
  '&[aria-pressed=true]': {
    color: 'domain.accentForeground',
    bg: 'domain.accent',
    borderColor: 'domain.accent',
  },
})
const panel = css({
  display: 'grid',
  gap: '3',
  alignContent: 'start',
  borderTopWidth: { base: '1px', lg: '0' },
  borderLeftWidth: { base: '0', lg: '1px' },
  borderColor: 'border/60',
  pt: { base: '4', lg: '0' },
  pl: { base: '0', lg: '6' },
})
const big = css({
  fontFamily: 'mono',
  fontVariantNumeric: 'tabular-nums',
  fontSize: '4xl',
  lineHeight: '1',
})
const small = css({ textStyle: 'xs', color: 'muted.foreground' })

export function DnaExplorer({ data }: { data: ChessIdentity }) {
  const periods = data.periods
  const scrubId = useId()
  const compareId = useId()
  // 0 = every game; k = period k - 1.
  const [windowIndex, setWindowIndex] = useState(0)
  const [compare, setCompare] = useState<string>(
    periods.length >= 2 ? (periods[periods.length - 2]?.id ?? 'none') : 'none'
  )
  const [selectedId, setSelectedId] = useState<string>(data.dimensions[0]?.id ?? 'precision')

  const current = windowIndex === 0 ? null : (periods[windowIndex - 1] ?? null)
  const ghostPeriod = periods.find(p => p.id === compare && p.id !== current?.id) ?? null
  const labelOf = useMemo(
    () => new Map(data.dimensions.map(d => [d.id, d.label])),
    [data.dimensions]
  )
  const dimensions = useMemo(
    () =>
      current
        ? current.dimensions.map(d => ({
            id: d.id,
            label: labelOf.get(d.id) ?? d.id,
            value: d.value,
            n: d.n,
          }))
        : data.dimensions.map(d => ({ id: d.id, label: d.label, value: d.value, n: d.n })),
    [current, data.dimensions, labelOf]
  )
  const ghost = useMemo(
    () =>
      ghostPeriod
        ? ghostPeriod.dimensions.map(d => ({
            id: d.id,
            label: labelOf.get(d.id) ?? d.id,
            value: d.value,
            n: d.n,
          }))
        : null,
    [ghostPeriod, labelOf]
  )
  const facets = useMemo(() => dnaFacets(dimensions, ghost), [dimensions, ghost])
  const facet = facets.find(f => f.id === selectedId) ?? facets[0]
  const meta = data.dimensions.find(d => d.id === facet?.id)
  const windowLabel = current
    ? `${monthLabel(current.id)}, ${current.games} parties`
    : 'Toutes les parties'

  const fallback = (
    <div className={css({ display: 'grid', justifyItems: 'center', py: '4' })}>
      <DnaSculpture dimensions={dimensions} ghost={ghost} selectedId={facet?.id ?? null} />
    </div>
  )

  return (
    <div className={layout}>
      <div className={css({ display: 'grid', gap: '4', minW: '0' })}>
        <ChessStage
          Scene={LazyDnaSculpture}
          props={{
            facets,
            selectedId: facet?.id ?? null,
            onSelect: setSelectedId,
            showGhost: ghost !== null,
          }}
          fallback={fallback}
          label="Sculpture ADN"
          height={420}
        />
        <div className={controls}>
          <div className={field}>
            <label htmlFor={scrubId}>Fenêtre : {windowLabel}</label>
            <input
              id={scrubId}
              type="range"
              min={0}
              max={periods.length}
              step={1}
              value={windowIndex}
              onChange={event => setWindowIndex(Number(event.target.value))}
              aria-valuetext={windowLabel}
              className={css({ w: 'full', minH: '11', accentColor: 'domain.accent' })}
            />
          </div>
          <div className={field}>
            <label htmlFor={compareId}>Fantôme comparé</label>
            <select
              id={compareId}
              className={select}
              value={compare}
              onChange={event => setCompare(event.target.value)}
            >
              <option value="none">Aucun</option>
              {periods.map(p => (
                <option key={p.id} value={p.id}>
                  {monthLabel(p.id)} ({p.games})
                </option>
              ))}
            </select>
          </div>
        </div>
        <div role="group" aria-label="Facettes" className={facetList}>
          {facets.map(f => (
            <button
              key={f.id}
              type="button"
              className={facetButton}
              aria-pressed={f.id === facet?.id}
              onClick={() => setSelectedId(f.id)}
            >
              {f.label} {formatNumber(f.value, 0)}
            </button>
          ))}
        </div>
        <LabSection title="Lecture de la sculpture">
          <ul className={legend}>
            <li>Angle : une dimension, Précision en premier</li>
            <li>Rayon : la valeur, de 0 à 100</li>
            <li>Hauteur : l’échantillon n, échelle logarithmique</li>
            <li>
              Anneau <span style={{ color: SCENE.brass }}>laiton</span> : la valeur 50
            </li>
            <li>Fil de laiton : la période comparée</li>
            <li>Encoche basse : dimension non mesurée, jamais zéro</li>
          </ul>
        </LabSection>
      </div>
      <aside className={panel} aria-live="polite" aria-label="Facette sélectionnée">
        <span className={css({ textStyle: 'eyebrow', color: 'muted.foreground' })}>
          {facet?.label}
        </span>
        <span className={big}>{formatNumber(facet?.value ?? null, 0)}</span>
        <span className={small}>
          n {facet?.n ?? 0}, {windowLabel.toLowerCase()}
          {facet?.delta === null || facet?.delta === undefined || !ghostPeriod
            ? ''
            : `, ${formatSigned(facet.delta, 0)} contre ${monthLabel(ghostPeriod.id)}`}
        </span>
        <p className={css({ textStyle: 'sm' })}>{meta?.formula}</p>
        <p className={small}>{meta?.limits}</p>
        <div className={css({ display: 'grid', gap: '1' })}>
          <span className={css({ textStyle: 'microLabel', color: 'muted.foreground' })}>
            Parties de référence (toutes périodes)
          </span>
          {meta && meta.evidenceGameIds.length > 0 ? (
            <ul
              className={css({
                display: 'flex',
                flexWrap: 'wrap',
                gap: '2',
                textStyle: 'sm',
                fontFamily: 'mono',
              })}
            >
              {meta.evidenceGameIds.slice(0, 8).map(gameId => (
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
          ) : (
            <span className={small}>Aucune partie de référence.</span>
          )}
        </div>
      </aside>
    </div>
  )
}
