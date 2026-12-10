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
import { LegendSwatch, Sparkline, useChartWidth } from '@/domains/rift/components/charts'
import {
  enoughSample,
  Guarded,
  linkStyle,
  Method,
  mono,
  pageTitle,
  QueryView,
  SampleNote,
  Section,
  SourceLine,
  ToggleButton,
} from '@/domains/rift/components/primitives'
import { fmtDec, fmtPct, fmtPoints, fmtSigned, ROLE_FR } from '@/domains/rift/format'
import { LazyPointCloud } from '@/domains/rift/scenes/loaders'
import type { CloudPoint } from '@/domains/rift/scenes/point-cloud-scene'
import { type LegendItem, SceneFrame } from '@/domains/rift/scenes/scene-frame'
import { extent, nebulaCloud, rollingWinRate, scaleLinear } from '@/domains/rift/view-models'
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

const NEBULA_LEGEND: LegendItem[] = [
  { kind: 'dot', tone: 'positive', label: 'Victoire' },
  { kind: 'dot', tone: 'negative', label: 'Défaite' },
  { kind: 'line', tone: 'muted', label: 'Axes croisés sur votre partie médiane' },
]

function Lab({ data }: { data: RiftLab }) {
  const navigate = useNavigate()
  const [filter, setFilter] = useState<'win' | 'loss' | null>(null)
  const cloud = nebulaCloud(data.nebula)
  const points: CloudPoint[] = cloud.map(point => ({
    id: point.matchId,
    name: `${point.win ? 'Victoire' : 'Défaite'}, patch ${point.raw.patch}`,
    detail: `or à 15 min ${fmtSigned(point.raw.goldDiff15)}, ${fmtDec(point.raw.csPerMin)} cs/min`,
    x: point.x,
    y: point.y,
    z: point.z,
    size: 0.032,
    tone: point.win ? 'positive' : 'negative',
    group: point.win ? 'win' : 'loss',
  }))
  const size = 360
  const nebulaFallback = (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      className={css({ w: 'full', maxW: 'xl', h: 'auto' })}
      role="img"
      aria-label="Data Nebula en 2D : écart d’or à 15 min (horizontal) contre CS par minute (vertical), centrés sur la partie médiane"
    >
      <title>Data Nebula, projection 2D</title>
      <line x1={size / 2} x2={size / 2} y1="8" y2={size - 8} stroke={token('colors.border')} />
      <line x1="8" x2={size - 8} y1={size / 2} y2={size / 2} stroke={token('colors.border')} />
      {cloud.map(point => (
        <circle
          key={point.matchId}
          cx={(point.x + 1) * (size / 2 - 10) + 10}
          cy={size - ((point.y + 1) * (size / 2 - 10) + 10)}
          r="3.5"
          fill={point.win ? token('colors.positive') : token('colors.negative')}
          fillOpacity="0.75"
        >
          <title>{`${point.win ? 'Victoire' : 'Défaite'}, or à 15 min ${fmtSigned(point.raw.goldDiff15)}, ${fmtDec(point.raw.csPerMin)} cs/min`}</title>
        </circle>
      ))}
    </svg>
  )

  return (
    <>
      <styled.header display="grid" gap="3">
        <h1 className={pageTitle}>Laboratoire expérimental</h1>
        <SourceLine provenance={data.provenance} source={data.source} />
      </styled.header>

      <Section
        id="rift-nebula"
        title="Data Nebula"
        actions={
          <styled.div display="flex" gap="2" role="group" aria-label="Filtrer les parties">
            <ToggleButton pressed={filter === null} onClick={() => setFilter(null)}>
              Toutes
            </ToggleButton>
            <ToggleButton pressed={filter === 'win'} onClick={() => setFilter('win')}>
              Victoires
            </ToggleButton>
            <ToggleButton pressed={filter === 'loss'} onClick={() => setFilter('loss')}>
              Défaites
            </ToggleButton>
          </styled.div>
        }
      >
        <SceneFrame
          Scene={LazyPointCloud}
          props={{
            points,
            filter,
            axes: NEBULA_AXES,
            label:
              'Data Nebula : une sphère par partie, x écart d’or à 15 min, y CS par minute, z participation aux kills',
            onSelect: (id: string) =>
              void navigate({ to: '/rift/parties/$matchId', params: { matchId: id } }),
          }}
          fallback={nebulaFallback}
          label="Data Nebula"
          question="Vos victoires se détachent-elles par l’or, le farm et la présence ?"
          legend={NEBULA_LEGEND}
          height={460}
        />
        <Method>
          Chaque axe est centré sur votre partie médiane, du 5e au 95e percentile entre les deux
          bords. Analyse exploratoire : elle décrit des formes et des proximités, pas des causes.
          Cliquer une partie ouvre son replay.
        </Method>
      </Section>

      <Section id="rift-ocean" title="Performance Ocean">
        <PerformanceOcean data={data} />
      </Section>

      <Section id="rift-trajectories" title="Trajectoires de parties">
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
              <styled.div
                display="flex"
                justifyContent="space-between"
                gap="2"
                alignItems="baseline"
              >
                <styled.p fontWeight="medium">{cluster.label}</styled.p>
                <styled.span textStyle="sm" className={mono}>
                  <Guarded n={cluster.n}>{fmtPct(cluster.winRate)}</Guarded>
                </styled.span>
              </styled.div>
              <Sparkline
                values={cluster.centroid}
                label={`Courbe centrale du groupe ${cluster.label}, écart d’or de lane de 0 à 25 min`}
                zeroLine
              />
              <styled.div display="flex" justifyContent="space-between" gap="2">
                <styled.span textStyle="xs" color="muted.foreground" className={mono}>
                  {cluster.n} parties
                </styled.span>
                {cluster.matchIds[0] ? (
                  <Link
                    to="/rift/parties/$matchId"
                    params={{ matchId: cluster.matchIds[0] }}
                    className={linkStyle}
                  >
                    Exemple
                  </Link>
                ) : null}
              </styled.div>
            </styled.li>
          ))}
        </styled.ul>
        <Method>
          {data.trajectories.method} {data.trajectories.disclaimer}
        </Method>
      </Section>

      <Section id="rift-ecosystem" title="Graphe de l’écosystème">
        <EcosystemGraph data={data} />
        <styled.div display="flex" flexWrap="wrap" gap="5" textStyle="xs" color="muted.foreground">
          <LegendSwatch kind="line" tone="positive" label="Synergie" />
          <LegendSwatch kind="dashed" tone="accent" label="Contre" />
          <span>Épaisseur : écart au taux attendu</span>
        </styled.div>
        <Method>{data.ecosystem.method}</Method>
      </Section>

      <Section id="rift-anomalies" title="Anomalies de méta">
        {data.anomalies.length === 0 ? (
          <styled.p textStyle="sm" color="muted.foreground">
            Aucune anomalie au-dessus de 50 parties.
          </styled.p>
        ) : (
          <styled.ul display="grid" gap="2" textStyle="sm">
            {data.anomalies.map(anomaly => (
              <styled.li
                key={`${anomaly.championId}-${anomaly.patch}`}
                display="flex"
                flexWrap="wrap"
                gap="3"
                alignItems="baseline"
              >
                <span>
                  {anomaly.name} sur {anomaly.patch}
                </span>
                <span className={mono}>
                  {fmtPct(anomaly.winRate)} contre {fmtPct(anomaly.baseline)}
                </span>
                <styled.span textStyle="xs" color="muted.foreground" className={mono}>
                  n = {anomaly.n}
                </styled.span>
              </styled.li>
            ))}
          </styled.ul>
        )}
      </Section>

      <Notebook data={data} />
    </>
  )
}

const NEBULA_AXES = ['Or à 15 min', 'CS par minute', 'Participation'] as const

/** Rolling win rate on one axis (0 to 100 %), the 50 % reference labelled, the last value direct. */
function PerformanceOcean({ data }: { data: RiftLab }) {
  const rolling = rollingWinRate(data.ocean.map(point => point.win))
  const [ref, width] = useChartWidth()
  const height = 180
  const pad = { left: 40, right: 44, top: 8, bottom: 20 }
  const plotW = width - pad.left - pad.right
  const plotH = height - pad.top - pad.bottom
  const x = scaleLinear([0, Math.max(1, rolling.length - 1)], [pad.left, pad.left + plotW])
  const y = scaleLinear([0, 1], [pad.top + plotH, pad.top])
  let path = ''
  let open = false
  rolling.forEach((value, index) => {
    if (value === null) {
      open = false
      return
    }
    path += `${open ? 'L' : 'M'}${x(index).toFixed(1)},${y(value).toFixed(1)}`
    open = true
  })
  const lastIndex = rolling.length - 1
  const last = rolling[lastIndex] ?? null
  const accent = token('colors.domain.accent')
  const muted = token('colors.muted.foreground')
  return (
    <div ref={ref}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className={svgBlock}
        role="img"
        aria-label={`Taux de victoire glissant sur 20 parties, dernière valeur ${fmtPct(last)}`}
      >
        <title>Taux de victoire glissant sur 20 parties</title>
        {[0, 0.5, 1].map(tick => (
          <g key={tick}>
            <line
              x1={pad.left}
              x2={pad.left + plotW}
              y1={y(tick)}
              y2={y(tick)}
              stroke={token('colors.border')}
              strokeOpacity={tick === 0.5 ? 1 : 0.5}
            />
            <text
              x={pad.left - 6}
              y={y(tick) + 4}
              textAnchor="end"
              fontSize="11"
              fill={muted}
              fontFamily="var(--fonts-mono)"
            >
              {fmtPct(tick)}
            </text>
          </g>
        ))}
        <path
          d={path}
          fill="none"
          stroke={accent}
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {last !== null ? (
          <>
            <circle
              cx={x(lastIndex)}
              cy={y(last)}
              r="4"
              fill={accent}
              stroke={token('colors.surface.1')}
              strokeWidth="2"
            />
            <text
              x={x(lastIndex) + 8}
              y={y(last) + 4}
              fontSize="12"
              fill={token('colors.foreground')}
              fontFamily="var(--fonts-mono)"
            >
              {fmtPct(last)}
            </text>
          </>
        ) : null}
        <text x={pad.left} y={height - 4} fontSize="11" fill={muted}>
          Partie 1
        </text>
        <text x={pad.left + plotW} y={height - 4} fontSize="11" fill={muted} textAnchor="end">
          Partie {rolling.length}
        </text>
      </svg>
    </div>
  )
}

function EcosystemGraph({ data }: { data: RiftLab }) {
  // The 16 strongest links: past that the ring turns into a hairball.
  const edges = [...data.ecosystem.edges]
    .sort((a, b) => Math.abs(b.lift) - Math.abs(a.lift))
    .slice(0, 16)
  const involved = new Set(edges.flatMap(edge => [edge.source, edge.target]))
  const nodes = data.ecosystem.nodes
    .filter(node => involved.has(node.championId))
    .sort((a, b) => a.championId - b.championId)
  // Room around the ring for the champion names (never clipped by the frame).
  const size = 520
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
              fontSize="11"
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
    <Section id="rift-notebook" title="Carnet de recherche">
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
              {enoughSample(Math.min(preset.result.comparison.n1, preset.result.comparison.n2))
                ? fmtDec(preset.result.comparison.difference)
                : 'échantillon insuffisant'}{' '}
              (n = {preset.result.comparison.n1} et {preset.result.comparison.n2})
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
