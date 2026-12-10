import { type Role, ROLES } from '@finance-os/rift/static'
import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { token } from '@finance-os/styled-system/tokens'
import { Button } from '@finance-os/ui/components'
import { useMutation, useQuery } from '@tanstack/react-query'
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import {
  fetchNotebookRun,
  type NotebookFilter,
  ownerMutations,
  prefetchRift,
  type RiftLab,
  riftQueries,
  useRiftScope,
} from '@/domains/rift/api'
import { Sparkline } from '@/domains/rift/components/charts'
import {
  Disclaimer,
  eyebrow,
  linkStyle,
  mono,
  QueryView,
  SampleNote,
  Section,
  SourceLine,
} from '@/domains/rift/components/primitives'
import { fmtDec, fmtPct, fmtPoints, ROLE_FR } from '@/domains/rift/format'
import { LazyPointCloud } from '@/domains/rift/scenes/loaders'
import type { CloudPoint } from '@/domains/rift/scenes/point-cloud-scene'
import { SceneFrame } from '@/domains/rift/scenes/scene-frame'
import {
  extent,
  linePath,
  nebulaCloud,
  rollingWinRate,
  scaleLinear,
} from '@/domains/rift/view-models'
import { authMeQueryOptions } from '@/features/auth-query-options'

export const Route = createFileRoute('/_app/rift/lab')({
  staticData: { domain: 'rift' },
  loader: ({ context }) => prefetchRift(context.queryClient, scope => [riftQueries.lab(scope)]),
  component: LabPage,
})

function LabPage() {
  const scope = useRiftScope()
  const lab = useQuery(riftQueries.lab(scope))
  return (
    <QueryView query={lab} label="Lab">
      {data => <Lab data={data} />}
    </QueryView>
  )
}

const svgBlock = css({ display: 'block', w: 'full', h: 'auto' })

function Lab({ data }: { data: RiftLab }) {
  const navigate = useNavigate()
  const cloud = nebulaCloud(data.nebula)
  const points: CloudPoint[] = cloud.map(point => ({
    id: point.matchId,
    label: `${point.raw.patch}, ${point.win ? 'victoire' : 'défaite'}, or à 15 min ${point.raw.goldDiff15}, ${point.raw.csPerMin} cs/min`,
    x: point.x,
    y: point.y,
    z: point.z,
    size: 0.03,
    tone: point.win ? 'positive' : 'negative',
  }))
  const size = 360
  const nebulaFallback = (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      className={css({ w: 'full', maxW: 'xl', h: 'auto' })}
      role="img"
      aria-label="Data Nebula en 2D : écart d’or à 15 min contre CS par minute"
    >
      <title>Data Nebula, projection 2D</title>
      {cloud.map(point => (
        <circle
          key={point.matchId}
          cx={(point.x + 1) * (size / 2 - 10) + 10}
          cy={size - ((point.y + 1) * (size / 2 - 10) + 10)}
          r="3"
          fill={point.win ? token('colors.positive') : token('colors.negative')}
          fillOpacity="0.7"
        >
          <title>{point.matchId}</title>
        </circle>
      ))}
    </svg>
  )

  return (
    <>
      <styled.header display="grid" gap="3">
        <span className={eyebrow}>Lab</span>
        <styled.h1 textStyle="3xl" fontWeight="semibold" letterSpacing="tight">
          Laboratoire expérimental
        </styled.h1>
        <SourceLine provenance={data.provenance} source={data.source} />
        <Disclaimer>
          Analyses exploratoires : elles décrivent des formes et des proximités, elles n’expliquent
          pas les causes.
        </Disclaimer>
      </styled.header>

      <Section id="rift-nebula" title="Data Nebula" kicker="Chaque point est une partie">
        <SceneFrame
          Scene={LazyPointCloud}
          props={{
            points,
            label:
              'Data Nebula : x écart d’or à 15 min, y CS par minute, z participation aux kills',
            onSelect: (id: string) =>
              void navigate({ to: '/rift/parties/$matchId', params: { matchId: id } }),
          }}
          fallback={nebulaFallback}
          label="Data Nebula"
          height={420}
        />
        <styled.p textStyle="xs" color="muted.foreground">
          Axes : écart d’or à 15 min, CS par minute, participation aux kills (normalisés). Bleu-vert
          : victoire, brique : défaite. Cliquer ouvre le replay.
        </styled.p>
      </Section>

      <styled.div display="grid" gap="8" gridTemplateColumns={{ base: '1fr', lg: '1fr 1fr' }}>
        <Section
          id="rift-ocean"
          title="Performance Ocean"
          kicker="Taux de victoire glissant sur 20 parties"
        >
          <PerformanceOcean data={data} />
        </Section>
        <Section id="rift-wormhole" title="Temporal Wormhole" kicker="L’ADN patch par patch">
          <TemporalWormhole data={data} />
        </Section>
      </styled.div>

      <Section
        id="rift-trajectories"
        title="Trajectoires de parties"
        kicker="Clustering des courbes d’or"
      >
        <styled.ul
          display="grid"
          gap="4"
          gridTemplateColumns={{
            base: '1fr',
            md: 'repeat(2, minmax(0, 1fr))',
            xl: 'repeat(4, minmax(0, 1fr))',
          }}
        >
          {data.trajectories.clusters.map(cluster => (
            <styled.li key={cluster.id} display="grid" gap="2">
              <styled.p fontWeight="medium">{cluster.label}</styled.p>
              <Sparkline
                values={cluster.centroid}
                label={`Courbe centrale du groupe ${cluster.label}`}
                zeroLine
              />
              <styled.p textStyle="xs" className={mono}>
                {cluster.n} parties, {fmtPct(cluster.winRate)} de victoires
              </styled.p>
              {cluster.matchIds[0] ? (
                <Link
                  to="/rift/parties/$matchId"
                  params={{ matchId: cluster.matchIds[0] }}
                  className={linkStyle}
                >
                  Exemple
                </Link>
              ) : null}
            </styled.li>
          ))}
        </styled.ul>
        <Disclaimer>
          {data.trajectories.method} {data.trajectories.disclaimer}
        </Disclaimer>
      </Section>

      <Section
        id="rift-ecosystem"
        title="Graphe de l’écosystème"
        kicker="Synergies et contres de la population"
      >
        <EcosystemGraph data={data} />
        <Disclaimer>{data.ecosystem.method}</Disclaimer>
      </Section>

      <Section
        id="rift-anomalies"
        title="Anomalies de méta"
        kicker="Garde-fou de volume : au moins 50 parties"
      >
        {data.anomalies.length === 0 ? (
          <styled.p textStyle="sm" color="muted.foreground">
            Aucune anomalie détectée au-dessus du garde-fou.
          </styled.p>
        ) : (
          <styled.ul display="grid" gap="2" textStyle="sm">
            {data.anomalies.map(anomaly => (
              <li key={`${anomaly.championId}-${anomaly.patch}`}>
                {anomaly.name} sur {anomaly.patch} : {fmtPct(anomaly.winRate)} contre{' '}
                {fmtPct(anomaly.baseline)} avant (z = {fmtDec(anomaly.zScore)}, n = {anomaly.n})
              </li>
            ))}
          </styled.ul>
        )}
      </Section>

      <Notebook data={data} />
    </>
  )
}

function PerformanceOcean({ data }: { data: RiftLab }) {
  const rolling = rollingWinRate(data.ocean.map(point => point.win))
  const width = 480
  const height = 160
  const path = linePath(rolling, width, height, [0, 1])
  const area = `${path}L${width},${height}L0,${height}Z`
  const y = scaleLinear([0, 1], [height, 0])
  return (
    <figure className={css({ display: 'grid', gap: '2' })}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className={svgBlock}
        role="img"
        aria-label="Taux de victoire glissant sur 20 parties"
      >
        <title>Performance Ocean</title>
        <path d={area} fill={token('colors.domain.accent')} fillOpacity="0.15" />
        <path d={path} fill="none" stroke={token('colors.domain.accent')} strokeWidth="2" />
        <line
          x1="0"
          x2={width}
          y1={y(0.5)}
          y2={y(0.5)}
          stroke={token('colors.border')}
          strokeDasharray="3 4"
        />
      </svg>
      <figcaption className={css({ textStyle: 'xs', color: 'muted.foreground' })}>
        Ligne pointillée : 50 %. Les 10 premières parties n’ont pas de valeur (fenêtre incomplète).
      </figcaption>
    </figure>
  )
}

function TemporalWormhole({ data }: { data: RiftLab }) {
  const size = 300
  const center = size / 2
  const windows = data.wormhole
  const dimensions = ['combat', 'economy', 'macro', 'adaptation'] as const
  return (
    <figure className={css({ display: 'grid', gap: '2' })}>
      <svg
        viewBox={`0 0 ${size} ${size}`}
        className={css({ w: 'full', maxW: '80', h: 'auto' })}
        role="img"
        aria-label="Tunnel temporel : un anneau par patch, le plus récent au centre, quatre arcs pour les dimensions"
      >
        <title>Temporal Wormhole</title>
        {windows.map((window, ringIndex) => {
          const radius = 130 - ringIndex * (100 / Math.max(1, windows.length))
          return (
            <g key={window.label}>
              <circle
                cx={center}
                cy={center}
                r={radius}
                fill="none"
                stroke={token('colors.border')}
              />
              {dimensions.map((dimension, index) => {
                const score = window.scores[dimension]
                if (score === null) return null
                const start = (index / 4) * Math.PI * 2 - Math.PI / 2
                const end = start + (score / 100) * (Math.PI / 2) * 0.95
                const x1 = center + Math.cos(start) * radius
                const y1 = center + Math.sin(start) * radius
                const x2 = center + Math.cos(end) * radius
                const y2 = center + Math.sin(end) * radius
                return (
                  <path
                    key={dimension}
                    d={`M${x1},${y1}A${radius},${radius} 0 0 1 ${x2},${y2}`}
                    fill="none"
                    stroke={token(`colors.chart.${index + 1}` as 'colors.chart.1')}
                    strokeWidth="5"
                    strokeLinecap="round"
                  >
                    <title>{`${window.label}, ${dimension} : ${score}`}</title>
                  </path>
                )
              })}
            </g>
          )
        })}
      </svg>
      <figcaption className={css({ textStyle: 'xs', color: 'muted.foreground' })}>
        Anneau extérieur : {windows[0]?.label}. Centre : {windows[windows.length - 1]?.label}. Arcs
        : combat, économie, macro, adaptation dans le sens horaire, longueur égale au score.
      </figcaption>
    </figure>
  )
}

function EcosystemGraph({ data }: { data: RiftLab }) {
  const edges = data.ecosystem.edges.slice(0, 40)
  const involved = new Set(edges.flatMap(edge => [edge.source, edge.target]))
  const nodes = data.ecosystem.nodes
    .filter(node => involved.has(node.championId))
    .sort((a, b) => a.championId - b.championId)
  const size = 420
  const center = size / 2
  const radius = 170
  const position = new Map(
    nodes.map((node, index) => {
      const angle = (index / Math.max(1, nodes.length)) * Math.PI * 2
      return [
        node.championId,
        { x: center + Math.cos(angle) * radius, y: center + Math.sin(angle) * radius, angle },
      ]
    })
  )
  const [lMin, lMax] = extent(edges.map(edge => edge.lift))
  const width = scaleLinear([lMin, lMax], [1, 4])
  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      className={css({ w: 'full', maxW: '2xl', h: 'auto' })}
      role="img"
      aria-label={`Graphe : ${nodes.length} champions, ${edges.length} liens`}
    >
      <title>Écosystème des champions</title>
      {edges.map(edge => {
        const from = position.get(edge.source)
        const to = position.get(edge.target)
        if (!from || !to) return null
        return (
          <path
            key={`${edge.kind}-${edge.source}-${edge.target}`}
            d={`M${from.x},${from.y}Q${center},${center} ${to.x},${to.y}`}
            fill="none"
            stroke={
              edge.kind === 'synergy' ? token('colors.positive') : token('colors.domain.accent')
            }
            strokeOpacity="0.55"
            strokeWidth={width(edge.lift)}
            strokeDasharray={edge.kind === 'counter' ? '4 3' : undefined}
          >
            <title>{`${edge.kind === 'synergy' ? 'Synergie' : 'Contre'} : ${fmtPct(edge.winRate)} sur ${edge.n} parties (${fmtPoints(edge.lift)})`}</title>
          </path>
        )
      })}
      {nodes.map(node => {
        const point = position.get(node.championId)
        if (!point) return null
        return (
          <g key={node.championId}>
            <circle cx={point.x} cy={point.y} r="4" fill={token('colors.foreground')} />
            <text
              x={center + Math.cos(point.angle) * (radius + 14)}
              y={center + Math.sin(point.angle) * (radius + 14) + 3}
              fontSize="9"
              textAnchor={Math.cos(point.angle) >= 0 ? 'start' : 'end'}
              fill={token('colors.muted.foreground')}
            >
              {node.name}
            </text>
          </g>
        )
      })}
    </svg>
  )
}

const METRICS = [
  { value: 'winRate', label: 'Taux de victoire' },
  { value: 'csPerMin', label: 'CS par minute' },
  { value: 'goldDiff15', label: 'Or à 15 min' },
  { value: 'kda', label: 'KDA' },
  { value: 'deathsPer10', label: 'Morts par 10 min' },
  { value: 'visionPerMin', label: 'Vision par minute' },
] as const

function FilterFields({
  legend,
  value,
  onChange,
}: {
  legend: string
  value: NotebookFilter
  onChange: (next: NotebookFilter) => void
}) {
  const set = <K extends keyof NotebookFilter>(
    key: K,
    raw: string,
    parse: (input: string) => NotebookFilter[K]
  ) => {
    const next = { ...value }
    if (raw === '') delete next[key]
    else next[key] = parse(raw)
    onChange(next)
  }
  return (
    <styled.fieldset
      display="grid"
      gap="2"
      borderWidth="1px"
      borderColor="border/60"
      rounded="surface"
      p="3"
    >
      <styled.legend textStyle="xs" px="1">
        {legend}
      </styled.legend>
      <styled.label display="grid" gap="1" textStyle="xs">
        Rôle
        <select
          value={value.role ?? ''}
          onChange={event => set('role', event.target.value, input => input as Role)}
        >
          <option value="">Tous</option>
          {ROLES.map(role => (
            <option key={role} value={role}>
              {ROLE_FR[role]}
            </option>
          ))}
        </select>
      </styled.label>
      <styled.label display="grid" gap="1" textStyle="xs">
        Position minimale dans la session
        <input
          type="number"
          min={1}
          max={20}
          value={value.minSessionIndex ?? ''}
          onChange={event => set('minSessionIndex', event.target.value, Number)}
        />
      </styled.label>
      <styled.label display="grid" gap="1" textStyle="xs">
        Position maximale dans la session
        <input
          type="number"
          min={1}
          max={20}
          value={value.maxSessionIndex ?? ''}
          onChange={event => set('maxSessionIndex', event.target.value, Number)}
        />
      </styled.label>
      <styled.label display="grid" gap="1" textStyle="xs">
        Durée minimale (min)
        <input
          type="number"
          min={0}
          max={90}
          value={value.minDurationMin ?? ''}
          onChange={event => set('minDurationMin', event.target.value, Number)}
        />
      </styled.label>
    </styled.fieldset>
  )
}

function Notebook({ data }: { data: RiftLab }) {
  const auth = useQuery(authMeQueryOptions())
  const [title, setTitle] = useState('Ma comparaison')
  const [metric, setMetric] = useState<(typeof METRICS)[number]['value']>('winRate')
  const [left, setLeft] = useState<NotebookFilter>({ minSessionIndex: 3 })
  const [right, setRight] = useState<NotebookFilter>({ maxSessionIndex: 2 })
  const run = useMutation({ mutationFn: fetchNotebookRun })
  const save = useMutation(ownerMutations.notebook())
  const result = run.data?.result
  return (
    <Section
      id="rift-notebook"
      title="Carnet de recherche"
      kicker="Comparaisons filtrées, sauvegardées par le propriétaire"
    >
      <styled.ul display="grid" gap="2" textStyle="sm">
        {data.notebookPresets.map(preset => (
          <styled.li
            key={preset.query.title}
            display="flex"
            flexWrap="wrap"
            gap="3"
            alignItems="center"
          >
            <span>{preset.query.title}</span>
            <styled.span textStyle="xs" className={mono}>
              {fmtDec(preset.result.comparison.difference)} (n = {preset.result.comparison.n1} et{' '}
              {preset.result.comparison.n2})
            </styled.span>
          </styled.li>
        ))}
      </styled.ul>
      <styled.form
        display="grid"
        gap="3"
        onSubmit={event => {
          event.preventDefault()
          run.mutate({ title, metric, left, right })
        }}
      >
        <styled.div display="flex" flexWrap="wrap" gap="3">
          <styled.label display="grid" gap="1" textStyle="xs">
            Titre
            <input value={title} maxLength={120} onChange={event => setTitle(event.target.value)} />
          </styled.label>
          <styled.label display="grid" gap="1" textStyle="xs">
            Mesure
            <select
              value={metric}
              onChange={event => setMetric(event.target.value as typeof metric)}
            >
              {METRICS.map(item => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </styled.label>
        </styled.div>
        <styled.div display="grid" gap="3" gridTemplateColumns={{ base: '1fr', md: '1fr 1fr' }}>
          <FilterFields legend="Groupe A" value={left} onChange={setLeft} />
          <FilterFields legend="Groupe B" value={right} onChange={setRight} />
        </styled.div>
        <styled.div display="flex" gap="3" alignItems="center" flexWrap="wrap">
          <Button type="submit" size="sm" variant="accent" disabled={run.isPending}>
            Comparer
          </Button>
          {auth.data?.mode === 'admin' ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={save.isPending}
              onClick={() => save.mutate({ title, metric, left, right })}
            >
              Sauvegarder dans le carnet
            </Button>
          ) : null}
          <styled.span role="status" textStyle="xs" color="muted.foreground">
            {save.isSuccess
              ? 'Sauvegardé'
              : save.isError
                ? 'Échec de la sauvegarde'
                : run.isError
                  ? 'Comparaison invalide'
                  : ''}
          </styled.span>
        </styled.div>
      </styled.form>
      {result ? (
        <styled.div display="grid" gap="1" aria-live="polite">
          <styled.p className={mono}>
            Différence A moins B :{' '}
            {metric === 'winRate'
              ? fmtPoints(result.comparison.difference)
              : fmtDec(result.comparison.difference)}
            , IC{' '}
            {metric === 'winRate'
              ? fmtPoints(result.comparison.interval.low)
              : fmtDec(result.comparison.interval.low)}{' '}
            à{' '}
            {metric === 'winRate'
              ? fmtPoints(result.comparison.interval.high)
              : fmtDec(result.comparison.interval.high)}
            , p = {fmtDec(result.comparison.pValue)}
          </styled.p>
          <SampleNote
            n={result.comparison.n1 + result.comparison.n2}
            status={result.comparison.status}
          />
        </styled.div>
      ) : null}
    </Section>
  )
}
