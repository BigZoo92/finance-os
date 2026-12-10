import { styled } from '@finance-os/styled-system/jsx'
import { SegmentedControl } from '@finance-os/ui/components'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import { useState } from 'react'
import { prefetchRift, type RiftIdentity, riftQueries, useRiftScope } from '@/domains/rift/api'
import { Sparkline } from '@/domains/rift/components/charts'
import {
  enoughSample,
  IntervalBar,
  linkStyle,
  Method,
  mono,
  QueryView,
  SampleNote,
  Section,
  SourceLine,
  srOnly,
  table,
  tableWrap,
  pageTitle,
} from '@/domains/rift/components/primitives'
import { CONFIDENCE_FR, fmtDec, fmtPct } from '@/domains/rift/format'
import { LazyDnaSculpture } from '@/domains/rift/scenes/loaders'
import { type LegendItem, SceneFrame } from '@/domains/rift/scenes/scene-frame'

export const Route = createFileRoute('/_app/rift/identite')({
  staticData: { domain: 'rift' },
  loader: ({ context }) =>
    prefetchRift(context.queryClient, scope => [riftQueries.identity(scope)]),
  component: IdentityPage,
})

const DNA_LEGEND: LegendItem[] = [
  { kind: 'line', tone: 'accent', label: 'Bras : votre score, au-dessus de la médiane' },
  { kind: 'line', tone: 'muted', label: 'Sous la médiane' },
  { kind: 'shell', tone: 'foreground', label: 'Coque : médiane de la population (50)' },
  { kind: 'ring', tone: 'foreground', label: 'Anneau : fenêtre comparée' },
  { kind: 'faded', tone: 'accent', label: 'Pâle : confiance faible' },
]

const fmtComponentValue = (unit: string, value: number | null) =>
  unit === '%' ? fmtPct(value) : fmtDec(value)

function IdentityPage() {
  const scope = useRiftScope()
  const identity = useQuery(riftQueries.identity(scope))
  return (
    <QueryView query={identity} label="Identité">
      {data => <Identity data={data} />}
    </QueryView>
  )
}

function Identity({ data }: { data: RiftIdentity }) {
  const [windowMode, setWindowMode] = useState<'patch' | 'block'>('patch')
  const windows = windowMode === 'patch' ? data.evolution.byPatch : data.evolution.byBlock
  const [compareIndex, setCompareIndex] = useState(0)
  const compare = windows[Math.min(compareIndex, windows.length - 1)] ?? null
  const dimensions = data.dna.dimensions.map(dimension => ({
    id: dimension.id,
    label: dimension.label,
    score: dimension.score,
    confidence: dimension.confidence,
  }))
  // A window under 10 games is not drawn: its scores would be noise.
  const compareUsable = compare !== null && enoughSample(compare.n)
  const ghost = compareUsable
    ? dimensions.map(dimension => ({
        ...dimension,
        score: compare.scores[dimension.id] ?? null,
        confidence: 'low' as const,
      }))
    : null

  const fallback = (
    <div className={tableWrap}>
      <table className={table}>
        <caption className={srOnly}>Scores ADN par dimension</caption>
        <thead>
          <tr>
            <th scope="col">Dimension</th>
            <th scope="col" data-num="">
              Score
            </th>
            <th scope="col">Confiance</th>
            <th scope="col" data-num="">
              n
            </th>
            {compare ? <th scope="col" data-num="">{`Fenêtre ${compare.label}`}</th> : null}
          </tr>
        </thead>
        <tbody>
          {data.dna.dimensions.map(dimension => (
            <tr key={dimension.id}>
              <td>{dimension.label}</td>
              <td data-num="">{dimension.score ?? 'n/d'}</td>
              <td>{CONFIDENCE_FR[dimension.confidence]}</td>
              <td data-num="">{dimension.n}</td>
              {compare ? <td data-num="">{compare.scores[dimension.id] ?? 'n/d'}</td> : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )

  return (
    <>
      <styled.header display="grid" gap="3">
        <h1 className={pageTitle}>ADN du joueur</h1>
        <SourceLine provenance={data.provenance} source={data.source} />
      </styled.header>

      <Section id="rift-sculpture" title="Sculpture ADN">
        <styled.div
          display="grid"
          gap="6"
          gridTemplateColumns={{ base: '1fr', lg: '1.3fr 1fr' }}
          alignItems="start"
        >
          <SceneFrame
            Scene={LazyDnaSculpture}
            props={{ dimensions, ghost }}
            fallback={fallback}
            label="Sculpture ADN du joueur"
            question="Sur quelles dimensions dépassez-vous la médiane ?"
            legend={DNA_LEGEND}
            height={440}
          />
          <styled.div display="grid" gap="4" alignContent="start">
            <styled.dl display="grid" gap="0" aria-label="Scores par dimension">
              {data.dna.dimensions.map(dimension => {
                const before = compareUsable ? (compare?.scores[dimension.id] ?? null) : null
                const delta =
                  before !== null && dimension.score !== null ? dimension.score - before : null
                return (
                  <styled.div
                    key={dimension.id}
                    display="grid"
                    gridTemplateColumns="1fr auto 4.5rem"
                    alignItems="baseline"
                    gap="3"
                    py="2"
                    borderBottomWidth="1px"
                    borderColor="border/50"
                  >
                    <styled.dt textStyle="sm">{dimension.label}</styled.dt>
                    <styled.dd
                      textStyle="2xl"
                      fontWeight="semibold"
                      color={
                        dimension.score !== null && dimension.score >= 50
                          ? 'domain.accent'
                          : 'foreground'
                      }
                    >
                      {dimension.score ?? 'n/d'}
                    </styled.dd>
                    <styled.dd
                      textStyle="xs"
                      color="muted.foreground"
                      className={mono}
                      textAlign="right"
                    >
                      {delta === null
                        ? ''
                        : `${delta > 0 ? '+' : delta < 0 ? '−' : ''}${Math.abs(delta)} depuis ${compare?.label ?? ''}`}
                    </styled.dd>
                  </styled.div>
                )
              })}
            </styled.dl>
            <SegmentedControl
              aria-label="Fenêtres d’évolution"
              size="sm"
              value={windowMode}
              onChange={next => {
                setWindowMode(next)
                setCompareIndex(0)
              }}
              options={[
                { value: 'patch', label: 'Par patch' },
                { value: 'block', label: 'Par 50 parties' },
              ]}
            />
            <styled.label display="grid" gap="1" textStyle="sm">
              <span>
                Fenêtre comparée : {compare?.label ?? 'aucune'}{' '}
                <styled.span color="muted.foreground" className={mono}>
                  {compareUsable ? `${compare?.n ?? 0} parties` : 'échantillon insuffisant'}
                </styled.span>
              </span>
              <input
                type="range"
                min={0}
                max={Math.max(0, windows.length - 1)}
                value={Math.min(compareIndex, windows.length - 1)}
                onChange={event => setCompareIndex(Number(event.target.value))}
              />
            </styled.label>
            <Method>{data.dna.method}</Method>
          </styled.div>
        </styled.div>
      </Section>

      <Section id="rift-mirrors" title="Miroirs statistiques">
        <div className={tableWrap}>
          <table className={table}>
            <caption className={srOnly}>
              Composantes de l’ADN, valeur du joueur et médiane de la population
            </caption>
            <thead>
              <tr>
                <th scope="col">Composante</th>
                <th scope="col" data-num="">
                  Vous
                </th>
                <th scope="col" data-num="">
                  Médiane
                </th>
                <th scope="col">Percentile (IC 95 %)</th>
                <th scope="col" data-num="">
                  n
                </th>
              </tr>
            </thead>
            <tbody>
              {data.dna.dimensions.flatMap(dimension =>
                dimension.components.map(component => (
                  <tr key={`${dimension.id}-${component.id}`}>
                    <td>
                      {component.label}
                      <styled.span display="block" textStyle="xs" color="muted.foreground">
                        {dimension.label}
                      </styled.span>
                    </td>
                    <td data-num="">{fmtComponentValue(component.unit, component.value)}</td>
                    <td data-num="">
                      {fmtComponentValue(component.unit, component.populationMedian)}
                    </td>
                    <td>
                      {component.score === null ? (
                        <SampleNote n={component.n} status="insufficient-sample" />
                      ) : (
                        <styled.div
                          display="grid"
                          gridTemplateColumns="1fr 2.5rem"
                          gap="2"
                          alignItems="center"
                          minW="40"
                        >
                          <IntervalBar
                            value={component.score / 100}
                            low={(component.interval?.low ?? component.score) / 100}
                            high={(component.interval?.high ?? component.score) / 100}
                            label={component.label}
                          />
                          <span className={mono}>{component.score}</span>
                        </styled.div>
                      )}
                    </td>
                    <td data-num="">{component.n}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <Method label="Formules">
          <styled.ul display="grid" gap="1">
            {data.dna.dimensions.flatMap(dimension =>
              dimension.components.map(component => (
                <li key={`${dimension.id}-${component.id}`}>
                  {component.label} : {component.formula}
                </li>
              ))
            )}
          </styled.ul>
        </Method>
      </Section>

      <Section id="rift-evolution" title="Évolution de l’ADN">
        <styled.div
          display="grid"
          gap="5"
          gridTemplateColumns={{
            base: '1fr',
            md: 'repeat(2, minmax(0, 1fr))',
            xl: 'repeat(4, minmax(0, 1fr))',
          }}
        >
          {data.dna.dimensions.map(dimension => {
            const values = windows.map(window => window.scores[dimension.id] ?? null)
            return (
              <styled.div key={dimension.id} display="grid" gap="2">
                <styled.p textStyle="sm" fontWeight="medium">
                  {dimension.label}
                </styled.p>
                <Sparkline
                  values={values}
                  label={`${dimension.label} par fenêtre : ${values.map(value => value ?? 'n/d').join(', ')}`}
                />
                <styled.p textStyle="xs" color="muted.foreground" className={mono}>
                  {windows[0]?.label} : {values[0] ?? 'n/d'}, {windows[windows.length - 1]?.label} :{' '}
                  {values[values.length - 1] ?? 'n/d'}
                </styled.p>
              </styled.div>
            )
          })}
        </styled.div>
      </Section>

      <Section
        id="rift-archetypes"
        title="Archétypes de parties"
        actions={
          <Link to="/rift/lab" className={linkStyle}>
            Lab
          </Link>
        }
      >
        <styled.ul
          display="grid"
          gap="3"
          gridTemplateColumns={{ base: '1fr', md: 'repeat(2, minmax(0, 1fr))' }}
        >
          {data.archetypes.archetypes.map(archetype => (
            <styled.li
              key={archetype.id}
              display="grid"
              gap="1"
              borderWidth="1px"
              borderColor="border/60"
              rounded="surface"
              p="4"
            >
              <styled.p fontWeight="medium">
                {archetype.signature
                  .map(item => `${item.label} ${item.z > 0 ? 'haut' : 'bas'}`)
                  .join(', ')}
              </styled.p>
              <styled.p textStyle="sm" color="muted.foreground" className={mono}>
                {archetype.n} parties,{' '}
                {enoughSample(archetype.n)
                  ? `${fmtPct(archetype.winRate)} de victoires`
                  : 'échantillon insuffisant'}
              </styled.p>
              {archetype.matchIds[0] ? (
                <Link
                  to="/rift/parties/$matchId"
                  params={{ matchId: archetype.matchIds[0] }}
                  className={linkStyle}
                >
                  Voir une partie type
                </Link>
              ) : null}
            </styled.li>
          ))}
        </styled.ul>
        <Method label="Limites">{data.archetypes.disclaimer}</Method>
      </Section>
    </>
  )
}
