import { type Role, ROLES } from '@finance-os/rift/static'
import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { token } from '@finance-os/styled-system/tokens'
import { SegmentedControl } from '@finance-os/ui/components'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { prefetchRift, type RiftChampions, riftQueries, useRiftScope } from '@/domains/rift/api'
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
import { fmtDec, fmtInt, fmtPct, ROLE_FR } from '@/domains/rift/format'
import { LazyPointCloud } from '@/domains/rift/scenes/loaders'
import type { CloudPoint } from '@/domains/rift/scenes/point-cloud-scene'
import { type LegendItem, SceneFrame } from '@/domains/rift/scenes/scene-frame'
import { extent, scaleLinear } from '@/domains/rift/view-models'

/** Keyboard and touch route to the highlighted bodies: focusing a chip lights its body in 3D. */
const chip = css({
  display: 'inline-flex',
  alignItems: 'center',
  gap: '2',
  minH: '11',
  px: '3',
  rounded: 'control',
  borderWidth: '1px',
  borderColor: 'border',
  textStyle: 'sm',
  transitionProperty: 'border-color, background-color',
  transitionDuration: 'fast',
  transitionTimingFunction: 'outQuart',
  _before: { content: '""', boxSize: '2.5', rounded: 'full', bg: 'foreground' },
  '&[data-kind=pool]::before': { bg: 'domain.accent' },
  _hover: { borderColor: 'domain.accent', bg: 'domain.accentMuted/40' },
  _focusVisible: { outlineWidth: '2px', outlineColor: 'ring', outlineOffset: '2px' },
})

type Search = { role?: Role | undefined }

export const Route = createFileRoute('/_app/rift/champions/')({
  staticData: { domain: 'rift' },
  validateSearch: (search: Record<string, unknown>): Search =>
    typeof search.role === 'string' && (ROLES as readonly string[]).includes(search.role)
      ? { role: search.role as Role }
      : {},
  loaderDeps: ({ search }) => ({ role: search.role }),
  loader: ({ context, deps }) =>
    prefetchRift(context.queryClient, scope => [riftQueries.champions(scope, deps.role)]),
  component: ChampionsPage,
})

function ChampionsPage() {
  const { role } = Route.useSearch()
  const scope = useRiftScope()
  const champions = useQuery(riftQueries.champions(scope, role))
  return (
    <QueryView query={champions} label="Champions">
      {data => <Champions data={data} />}
    </QueryView>
  )
}

const GALAXY_LEGEND: LegendItem[] = [
  { kind: 'dot', tone: 'accent', label: 'Votre pool (5 parties ou plus)' },
  { kind: 'dot', tone: 'foreground', label: 'Âme sœur recommandée' },
  { kind: 'faded', tone: 'muted', label: 'Autres champions' },
  { kind: 'size', tone: 'muted', label: 'Taille : parties de référence' },
]

function Champions({ data }: { data: RiftChampions }) {
  const navigate = useNavigate()
  const [focusId, setFocusId] = useState<string | null>(null)
  const pool = new Set(data.personal.filter(row => row.games >= 5).map(row => row.championId))
  const soulmates = new Set(data.soulmates.recommendations.map(item => item.championId))
  // Scale by the spread (root mean square), not the extreme point, so the cloud fills the frame.
  const scale =
    Math.sqrt(
      data.galaxy.points.reduce(
        (sum, point) => sum + point.x ** 2 + point.y ** 2 + point.z ** 2,
        0
      ) / Math.max(1, data.galaxy.points.length * 3)
    ) * 1.8 || 1
  const points: CloudPoint[] = data.galaxy.points.map(point => {
    const inPool = pool.has(point.championId)
    const soulmate = soulmates.has(point.championId)
    return {
      id: String(point.championId),
      name: point.name,
      detail: `${fmtInt(point.n)} parties de référence`,
      x: point.x / scale,
      y: point.y / scale,
      z: point.z / scale,
      size: (0.03 + Math.sqrt(point.n) / 1100) * (inPool || soulmate ? 1.4 : 1),
      tone: inPool ? 'accent' : soulmate ? 'foreground' : 'muted',
      pinned: inPool || soulmate,
    }
  })
  const highlighted = data.galaxy.points.filter(
    point => pool.has(point.championId) || soulmates.has(point.championId)
  )

  const size = 360
  const [xMin, xMax] = extent(
    data.galaxy.points.map(point => point.x),
    0.3
  )
  const [yMin, yMax] = extent(
    data.galaxy.points.map(point => point.y),
    0.3
  )
  const sx = scaleLinear([xMin, xMax], [12, size - 12])
  const sy = scaleLinear([yMin, yMax], [size - 12, 12])
  const fallback = (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      className={css({ w: 'full', maxW: '2xl', h: 'auto', overflow: 'visible' })}
      role="img"
      aria-label="Galaxie des champions en 2D, deux premiers axes"
    >
      <title>Galaxie des champions, projection sur les deux premiers axes</title>
      {data.galaxy.points.map(point => {
        const inPool = pool.has(point.championId)
        const soulmate = soulmates.has(point.championId)
        return (
          <a key={point.championId} href={`/rift/champions/${point.championId}`}>
            <circle
              cx={sx(point.x)}
              cy={sy(point.y)}
              r={inPool || soulmate ? 5.5 : 3.5}
              fill={token(
                inPool
                  ? 'colors.domain.accent'
                  : soulmate
                    ? 'colors.foreground'
                    : 'colors.muted.foreground'
              )}
              fillOpacity={inPool || soulmate ? 1 : 0.35}
            >
              <title>{point.name}</title>
            </circle>
            {inPool || soulmate ? (
              <text
                x={sx(point.x) + 8}
                y={sy(point.y) + 4}
                fontSize="11"
                fill={token('colors.foreground')}
              >
                {point.name}
              </text>
            ) : null}
          </a>
        )
      })}
    </svg>
  )

  return (
    <>
      <styled.header display="grid" gap="3">
        <h1 className={pageTitle}>Galaxie des champions</h1>
        <SourceLine provenance={data.provenance} source={data.source} />
      </styled.header>

      <Section id="rift-galaxy" title="Champion DNA">
        <SceneFrame
          Scene={LazyPointCloud}
          props={{
            points,
            focusId,
            label: 'Galaxie des champions : proximité égale profil de jeu similaire',
            onSelect: (id: string) =>
              void navigate({ to: '/rift/champions/$championId', params: { championId: id } }),
          }}
          fallback={fallback}
          label="Galaxie des champions"
          question="Quels champions jouent comme les vôtres ?"
          legend={GALAXY_LEGEND}
          height={480}
        />
        {highlighted.length > 0 ? (
          <styled.nav aria-label="Champions mis en avant" display="flex" flexWrap="wrap" gap="2">
            {highlighted.map(point => (
              <Link
                key={point.championId}
                to="/rift/champions/$championId"
                params={{ championId: String(point.championId) }}
                className={chip}
                data-kind={pool.has(point.championId) ? 'pool' : 'soulmate'}
                onMouseEnter={() => setFocusId(String(point.championId))}
                onMouseLeave={() => setFocusId(null)}
                onFocus={() => setFocusId(String(point.championId))}
                onBlur={() => setFocusId(null)}
              >
                {point.name}
              </Link>
            ))}
          </styled.nav>
        ) : null}
        <Method>
          {data.method} Axes :{' '}
          {data.galaxy.axes
            .map(
              (axis, index) =>
                `axe ${index + 1} (${fmtPct(axis.explainedVariance)}) ${axis.topLoadings.map(item => item.feature).join(', ')}`
            )
            .join(' puis ')}
          .
        </Method>
      </Section>

      <Section id="rift-soulmate" title="Champion Soulmate">
        {data.soulmates.status !== 'ok' ? (
          <SampleNote n={data.soulmates.n} status="insufficient-sample" />
        ) : (
          <styled.ul
            display="grid"
            gap="4"
            gridTemplateColumns={{
              base: '1fr',
              md: 'repeat(2, minmax(0, 1fr))',
              xl: 'repeat(3, minmax(0, 1fr))',
            }}
          >
            {data.soulmates.recommendations.map(item => (
              <styled.li
                key={item.championId}
                display="grid"
                gap="2"
                borderWidth="1px"
                borderColor="border/60"
                rounded="surface"
                p="4"
              >
                <styled.div display="flex" justifyContent="space-between" gap="2">
                  <Link
                    to="/rift/champions/$championId"
                    params={{ championId: String(item.championId) }}
                    className={linkStyle}
                  >
                    {item.name}
                  </Link>
                  <span className={mono}>{fmtDec(item.similarity * 100)} %</span>
                </styled.div>
                <styled.p textStyle="sm">
                  Points communs :{' '}
                  {item.reasons.map(reason => reason.feature.toLowerCase()).join(', ')}
                </styled.p>
                {item.divergence ? (
                  <styled.p textStyle="xs" color="muted.foreground">
                    Différence : {item.divergence.feature.toLowerCase()}
                  </styled.p>
                ) : null}
                <SampleNote n={item.populationN} />
              </styled.li>
            ))}
          </styled.ul>
        )}
        <Method label="Limites">{data.soulmates.limits.join(' ')}</Method>
      </Section>

      <Section
        id="rift-pool-lab"
        title="Champion Pool Lab"
        actions={
          <SegmentedControl
            aria-label="Rôle analysé"
            size="sm"
            value={data.role}
            onChange={next => void navigate({ to: '/rift/champions', search: { role: next } })}
            options={ROLES.map(value => ({ value, label: ROLE_FR[value] }))}
          />
        }
      >
        <styled.div display="grid" gap="6" gridTemplateColumns={{ base: '1fr', lg: '1fr 1fr' }}>
          <styled.div display="grid" gap="3">
            <styled.p textStyle="2xl" fontWeight="semibold" className={mono}>
              {fmtPct(data.poolLab.coverage)}
            </styled.p>
            <styled.p textStyle="sm" color="muted.foreground">
              des choix adverses couverts par votre pool :{' '}
              {data.poolLab.pool.map(item => `${item.name} (${item.personalGames})`).join(', ') ||
                'aucun champion avec 5 parties'}
            </styled.p>
            {data.poolLab.suggestion ? (
              <styled.p textStyle="sm">
                Ajout le plus utile : <strong>{data.poolLab.suggestion.name}</strong>, couvre{' '}
                {data.poolLab.suggestion.gapsCovered} manques (
                {fmtPct(data.poolLab.suggestion.pickRateCovered)} des choix).
              </styled.p>
            ) : null}
            {data.poolLab.redundancy[0] ? (
              <styled.p textStyle="xs" color="muted.foreground">
                Paire la plus redondante : similarité{' '}
                {fmtPct(data.poolLab.redundancy[0].similarity)}
              </styled.p>
            ) : null}
            <Method>{data.poolLab.method}</Method>
          </styled.div>
          <div className={tableWrap}>
            <table className={table}>
              <caption className={srOnly}>Manques de couverture</caption>
              <thead>
                <tr>
                  <th scope="col">Adversaire non couvert</th>
                  <th scope="col" data-num="">
                    Fréquence
                  </th>
                  <th scope="col" data-num="">
                    Meilleure réponse
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.poolLab.gaps.slice(0, 8).map(gap => (
                  <tr key={gap.enemyChampionId}>
                    <td>{gap.name}</td>
                    <td data-num="">{fmtPct(gap.pickRate)}</td>
                    <td data-num="">
                      {gap.bestPosterior === null ? 'n/d' : fmtPct(gap.bestPosterior)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </styled.div>
      </Section>

      <Section id="rift-mastery" title="Musée de la maîtrise et gravité">
        <styled.div display="grid" gap="6" gridTemplateColumns={{ base: '1fr', lg: '1fr 1fr' }}>
          <ChampionGravity data={data} />
          <div className={tableWrap}>
            <table className={table}>
              <caption className={srOnly}>Maîtrise par champion</caption>
              <thead>
                <tr>
                  <th scope="col">Champion</th>
                  <th scope="col" data-num="">
                    Niveau
                  </th>
                  <th scope="col" data-num="">
                    Points
                  </th>
                  <th scope="col" data-num="">
                    Parties observées
                  </th>
                  <th scope="col">Victoires</th>
                </tr>
              </thead>
              <tbody>
                {data.masteries.map(mastery => (
                  <tr key={mastery.championId}>
                    <td>
                      <Link
                        to="/rift/champions/$championId"
                        params={{ championId: String(mastery.championId) }}
                        className={linkStyle}
                      >
                        {mastery.name}
                      </Link>
                    </td>
                    <td data-num="">{mastery.level}</td>
                    <td data-num="">{fmtInt(mastery.points)}</td>
                    <td data-num="">{mastery.games}</td>
                    <td>
                      {(() => {
                        const row = data.personal.find(
                          item => item.championId === mastery.championId
                        )
                        return row && enoughSample(row.games) ? (
                          <IntervalBar
                            value={row.winRate}
                            low={row.wilson.low}
                            high={row.wilson.high}
                            label={`${mastery.name}, victoires`}
                          />
                        ) : (
                          <styled.span textStyle="xs" color="muted.foreground">
                            échantillon insuffisant
                          </styled.span>
                        )
                      })()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </styled.div>
      </Section>
    </>
  )
}

/** Champion Gravity: mastery points (x, log) against observed win rate (y), size = games. */
function ChampionGravity({ data }: { data: RiftChampions }) {
  // A win rate on fewer than 10 games is noise: those champions are not placed.
  const rows = data.masteries.filter(item => item.winRate !== null && enoughSample(item.games))
  const width = 420
  const height = 260
  const pad = 36
  const [pMin, pMax] = extent(
    rows.map(row => Math.log10(Math.max(1, row.points))),
    0.1
  )
  const x = scaleLinear([pMin, pMax], [pad, width - 12])
  const y = scaleLinear([0, 1], [height - pad, 12])
  return (
    <figure className={css({ display: 'grid', gap: '2' })}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className={css({ w: 'full', h: 'auto' })}
        role="img"
        aria-label="Gravité des champions : points de maîtrise contre taux de victoire observé"
      >
        <title>Gravité des champions</title>
        <line x1={pad} x2={width - 12} y1={y(0.5)} y2={y(0.5)} stroke={token('colors.border')} />
        <text
          x={pad - 6}
          y={y(0.5) + 4}
          textAnchor="end"
          fontSize="11"
          fill={token('colors.muted.foreground')}
        >
          50 %
        </text>
        {rows.map(row => (
          <g key={row.championId}>
            <circle
              cx={x(Math.log10(Math.max(1, row.points)))}
              cy={y(row.winRate ?? 0.5)}
              r={4 + Math.sqrt(row.games)}
              fill={token('colors.domain.accent')}
              fillOpacity="0.35"
              stroke={token('colors.domain.accent')}
            >
              <title>{`${row.name} : ${fmtInt(row.points)} points, ${fmtPct(row.winRate)} sur ${row.games} parties`}</title>
            </circle>
            <text
              x={x(Math.log10(Math.max(1, row.points)))}
              y={y(row.winRate ?? 0.5) - 8 - Math.sqrt(row.games)}
              textAnchor="middle"
              fontSize="11"
              fill={token('colors.foreground')}
            >
              {row.name}
            </text>
          </g>
        ))}
        <text
          x={width / 2}
          y={height - 6}
          textAnchor="middle"
          fontSize="11"
          fill={token('colors.muted.foreground')}
        >
          Points de maîtrise (échelle log)
        </text>
      </svg>
      <figcaption className={css({ textStyle: 'xs', color: 'muted.foreground' })}>
        Taille : parties observées. Sous 10 parties, un champion n’est pas placé.
      </figcaption>
    </figure>
  )
}
