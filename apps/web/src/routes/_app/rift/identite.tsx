import { styled } from '@finance-os/styled-system/jsx'
import { SegmentedControl } from '@finance-os/ui/components'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import { useState } from 'react'
import { prefetchRift, type RiftIdentity, riftQueries, useRiftScope } from '@/domains/rift/api'
import { Sparkline } from '@/domains/rift/components/charts'
import {
  Disclaimer,
  eyebrow,
  IntervalBar,
  linkStyle,
  mono,
  QueryView,
  SampleNote,
  Section,
  SourceLine,
  srOnly,
  table,
  tableWrap,
} from '@/domains/rift/components/primitives'
import { CONFIDENCE_FR, fmtDec, fmtPct } from '@/domains/rift/format'
import { LazyDnaSculpture } from '@/domains/rift/scenes/loaders'
import { SceneFrame } from '@/domains/rift/scenes/scene-frame'

export const Route = createFileRoute('/_app/rift/identite')({
  staticData: { domain: 'rift' },
  loader: ({ context }) =>
    prefetchRift(context.queryClient, scope => [riftQueries.identity(scope)]),
  component: IdentityPage,
})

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
  const ghost = compare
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
        <span className={eyebrow}>Identité</span>
        <styled.h1 textStyle="3xl" fontWeight="semibold" letterSpacing="tight">
          ADN du joueur
        </styled.h1>
        <SourceLine provenance={data.provenance} source={data.source} />
      </styled.header>

      <Section
        id="rift-sculpture"
        title="Sculpture ADN"
        kicker="Combat, économie, macro, adaptation"
      >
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
            height={400}
          />
          <styled.div display="grid" gap="4">
            <Disclaimer>
              Longueur d’un bras : score de la dimension. Coque : médiane de la population (50).
              Opacité : confiance. Fantôme filaire : fenêtre comparée.
            </Disclaimer>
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
              Fenêtre comparée : {compare?.label ?? 'aucune'} ({compare?.n ?? 0} parties)
              <input
                type="range"
                min={0}
                max={Math.max(0, windows.length - 1)}
                value={Math.min(compareIndex, windows.length - 1)}
                onChange={event => setCompareIndex(Number(event.target.value))}
              />
            </styled.label>
            <styled.p textStyle="xs" color="muted.foreground">
              {data.dna.method}
            </styled.p>
          </styled.div>
        </styled.div>
      </Section>

      <Section
        id="rift-mirrors"
        title="Miroirs statistiques"
        kicker="Vous face à la population du même rôle"
      >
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
                <th scope="col">Formule</th>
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
                    <td>
                      <styled.span textStyle="xs" color="muted.foreground">
                        {component.formula}
                      </styled.span>
                    </td>
                    <td data-num="">{component.n}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Section>

      <Section id="rift-evolution" title="Évolution de l’ADN" kicker="Fenêtres successives">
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
        kicker="Exploratoire"
        actions={
          <Link to="/rift/lab" className={linkStyle}>
            Lab
          </Link>
        }
      >
        <Disclaimer>{data.archetypes.disclaimer}</Disclaimer>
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
                {archetype.n} parties, {fmtPct(archetype.winRate)} de victoires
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
      </Section>
    </>
  )
}
