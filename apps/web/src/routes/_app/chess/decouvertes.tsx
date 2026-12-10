import { css } from '@finance-os/styled-system/css'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { chessQueries } from '@/domains/chess/api'
import { AdvantageSankey } from '@/domains/chess/charts'
import { Bars, EvalCurve, LabSection, tableClass } from '@/domains/chess/components'
import {
  Disclosure,
  ForestPlot,
  InsufficientSample,
  KeyFigure,
  TrendChart,
} from '@/domains/chess/essentials'
import { ChessFrame } from '@/domains/chess/frame'
import { SCENE } from '@/domains/chess/palette'
import { validateChessSearch } from '@/domains/chess/search'
import { Section } from '@/domains/chess/use-section'
import { formatNumber } from '@/domains/chess/view-model'
import { prefetchPanelQuery } from '@/features/route-prefetch'

export const Route = createFileRoute('/_app/chess/decouvertes')({
  staticData: { domain: 'chess' },
  validateSearch: validateChessSearch,
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps }) =>
    prefetchPanelQuery(context.queryClient, chessQueries.discoveries(deps)),
  component: DiscoveriesPage,
})

const STATUS_LABELS: Record<string, string> = {
  robust: 'Robuste',
  exploratory: 'Exploratoire',
  insufficient: 'Données insuffisantes',
}
const WEATHER: Record<string, string> = {
  soleil: 'Soleil',
  nuages: 'Nuages',
  orage: 'Orage',
  inconnu: 'Inconnu',
}

function Scatter({
  points,
  label,
  xLabel,
  yLabel,
}: {
  points: readonly { x: number; y: number }[]
  label: string
  xLabel: string
  yLabel: string
}) {
  const maxX = Math.max(1, ...points.map(p => p.x))
  const maxY = Math.max(0.0001, ...points.map(p => p.y))
  return (
    <svg
      viewBox="0 0 320 180"
      className={css({ w: 'full', h: 'auto', maxW: 'lg' })}
      role="img"
      aria-label={`${label}. Abscisse ${xLabel}, ordonnée ${yLabel}, ${points.length} points.`}
    >
      <rect width="320" height="180" rx="10" fill={SCENE.obsidian} />
      {points.map((p, i) => (
        <circle
          key={i}
          cx={12 + (p.x / maxX) * 296}
          cy={168 - (p.y / maxY) * 156}
          r="2.2"
          fill={SCENE.ivory}
          fillOpacity="0.7"
        />
      ))}
    </svg>
  )
}

function DiscoveriesPage() {
  const search = Route.useSearch()
  const discoveries = useQuery(chessQueries.discoveries(search))
  return (
    <ChessFrame
      heading="Découvertes"
      provenance={discoveries.data?.provenance ?? null}
      filters={{ to: '/chess/decouvertes' }}
    >
      <Section options={chessQueries.discoveries(search)}>
        {data => {
          const robust = data.research
            .filter(f => f.status === 'robust' && f.comparison)
            .sort(
              (a, b) =>
                Math.abs(b.comparison?.effectSize ?? 0) - Math.abs(a.comparison?.effectSize ?? 0)
            )[0]
          return (
            <>
              <KeyFigure
                label={robust ? robust.question : 'Découverte robuste'}
                value={
                  robust?.comparison ? (
                    `${robust.comparison.difference >= 0 ? '+' : ''}${formatNumber(robust.comparison.difference)}`
                  ) : (
                    <InsufficientSample />
                  )
                }
                detail={
                  robust?.comparison
                    ? `points de précision, ${robust.groupA} contre ${robust.groupB}`
                    : undefined
                }
              />
              <LabSection
                title="Questions testées"
                note="Écart de précision et intervalle à 95 %. Hedges g, p de Welch corrigé par Benjamini-Hochberg sur toute la famille. Parties non indépendantes. Seules les découvertes robustes sont en couleur."
              >
                <ForestPlot
                  rows={data.research.map(f => ({
                    id: f.id,
                    label: f.question,
                    detail: `${f.groupA} contre ${f.groupB}, ${STATUS_LABELS[f.status]?.toLowerCase() ?? ''}`,
                    value: f.comparison?.difference ?? null,
                    low: f.comparison?.interval.low ?? null,
                    high: f.comparison?.interval.high ?? null,
                    robust: f.status === 'robust',
                  }))}
                />
                <Disclosure summary="Statistiques">
                  <table className={tableClass}>
                    <thead>
                      <tr>
                        <th>Question</th>
                        <th>Écart</th>
                        <th>g</th>
                        <th>Intervalle</th>
                        <th>p corrigé</th>
                        <th>Statut</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.research.map(f => (
                        <tr key={f.id}>
                          <td>
                            {f.question}
                            <span
                              className={css({
                                display: 'block',
                                textStyle: 'xs',
                                color: 'muted.foreground',
                              })}
                            >
                              {f.groupA} contre {f.groupB}
                              {f.comparison ? ` (n ${f.comparison.nA} et ${f.comparison.nB})` : ''}
                            </span>
                          </td>
                          <td data-num="">{formatNumber(f.comparison?.difference ?? null)}</td>
                          <td data-num="">{formatNumber(f.comparison?.effectSize ?? null, 2)}</td>
                          <td data-num="">
                            {f.comparison
                              ? `${formatNumber(f.comparison.interval.low)} à ${formatNumber(f.comparison.interval.high)}`
                              : 'n.d.'}
                          </td>
                          <td data-num="">{formatNumber(f.adjustedP, 3)}</td>
                          <td>{STATUS_LABELS[f.status]}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </Disclosure>
              </LabSection>
              <LabSection title="Flux d’avantage" note={data.viz.definitions.advantageFlow}>
                <AdvantageSankey links={data.viz.advantageFlow} />
              </LabSection>
              <Disclosure summary="Plus d’explorations">
                <LabSection title="Modèle prédictif" note={data.model.reason}>
                  <p className={css({ textStyle: 'sm', fontFamily: 'mono' })}>
                    {data.model.status === 'accepted'
                      ? 'Accepté'
                      : data.model.status === 'rejected'
                        ? 'Rejeté'
                        : 'Insuffisant'}{' '}
                    : Brier base {formatNumber(data.model.brierBaseline, 4)}, modèle{' '}
                    {formatNumber(data.model.brierModel, 4)}, test n {data.model.testGames}
                  </p>
                </LabSection>
                <div
                  className={css({
                    display: 'grid',
                    gridTemplateColumns: { base: '1fr', md: '1fr 1fr' },
                    gap: '8',
                  })}
                >
                  <LabSection title="Sismographe" note={data.viz.definitions.seismograph}>
                    <EvalCurve
                      label="Amplitude moyenne des variations par demi-coup"
                      points={data.viz.seismograph.map(p => ({
                        ply: p.ply,
                        value: p.amplitude === null ? null : Math.min(1, p.amplitude * 4),
                      }))}
                    />
                  </LabSection>
                  <LabSection
                    title="Vélocité de décision"
                    note={data.viz.definitions.decisionVelocity}
                  >
                    <Scatter
                      label="Vélocité de décision"
                      xLabel="temps moyen par coup"
                      yLabel="précision"
                      points={data.viz.decisionVelocity.map(p => ({
                        x: p.meanSpentMs,
                        y: p.accuracy,
                      }))}
                    />
                  </LabSection>
                  <LabSection
                    title="Constellation des erreurs"
                    note={data.viz.definitions.mistakeConstellation}
                  >
                    <Scatter
                      label="Constellation des erreurs"
                      xLabel="demi-coup"
                      yLabel="perte"
                      points={data.viz.mistakeConstellation.map(p => ({ x: p.ply, y: p.loss }))}
                    />
                  </LabSection>
                  <LabSection title="Météo des échecs" note={data.viz.definitions.chessWeather}>
                    <Bars
                      rows={(['soleil', 'nuages', 'orage', 'inconnu'] as const).map(kind => {
                        const days = data.viz.chessWeather.filter(d => d.weather === kind).length
                        return { label: WEATHER[kind] ?? kind, value: days, display: `${days} j` }
                      })}
                    />
                  </LabSection>
                  <LabSection
                    title="Matrice de pression"
                    note={data.viz.definitions.pressureMatrix}
                  >
                    <Bars
                      rows={data.viz.pressureMatrix.map(cell => ({
                        label: `${cell.phase} ${cell.outcome === 'win' ? 'gain' : cell.outcome === 'loss' ? 'perte' : 'nulle'}`,
                        value: cell.pressure,
                        display: formatNumber(cell.pressure, 2),
                        n: cell.n,
                      }))}
                    />
                  </LabSection>
                  <LabSection title="Squelettes de pions" note={data.viz.definitions.pawnSkeleton}>
                    <ol
                      className={css({
                        display: 'grid',
                        gap: '1',
                        fontFamily: 'mono',
                        textStyle: 'xs',
                      })}
                    >
                      {data.viz.pawnSkeletons.slice(0, 5).map(s => (
                        <li key={s.skeleton}>
                          {s.games} parties
                          <pre className={css({ color: 'muted.foreground', lineHeight: '1.1' })}>
                            {s.skeleton.split('/').join('\n')}
                          </pre>
                        </li>
                      ))}
                    </ol>
                  </LabSection>
                  <LabSection
                    title="Empreinte du classement"
                    note={data.viz.definitions.ratingFingerprint}
                  >
                    <TrendChart
                      values={data.viz.ratingFingerprint.map(r => r.rating)}
                      label="Classement mensuel"
                      digits={0}
                      height={160}
                    />
                  </LabSection>
                </div>
                <LabSection title="Indice de chaos" note={data.viz.definitions.chaosIndex}>
                  <Bars
                    rows={[...data.viz.chaos]
                      .sort((a, b) => (b.chaos ?? 0) - (a.chaos ?? 0))
                      .slice(0, 8)
                      .map(row => ({
                        label: row.gameId,
                        value: row.chaos,
                        display: formatNumber(row.chaos, 0),
                      }))}
                  />
                </LabSection>
              </Disclosure>
            </>
          )
        }}
      </Section>
    </ChessFrame>
  )
}
