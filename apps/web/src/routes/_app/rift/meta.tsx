import { RANK_TIERS, type RankTier, type Role, ROLES } from '@finance-os/rift/static'
import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { token } from '@finance-os/styled-system/tokens'
import { SegmentedControl } from '@finance-os/ui/components'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import {
  type MetaSearch,
  prefetchRift,
  type RiftMeta,
  type RiftPatches,
  riftQueries,
  useRiftScope,
} from '@/domains/rift/api'
import { Sparkline } from '@/domains/rift/components/charts'
import {
  Disclaimer,
  enoughSample,
  Guarded,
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
import { fmtDec, fmtPct, fmtPoints, ROLE_FR, tierLabel } from '@/domains/rift/format'

const VIEWS = [
  { value: 'observatoire', label: 'Observatoire' },
  { value: 'meteo', label: 'Météo' },
  { value: 'genome', label: 'Génome' },
  { value: 'patchs', label: 'Patchs' },
] as const
type View = (typeof VIEWS)[number]['value']

type Search = MetaSearch & { vue?: View | undefined }

export const Route = createFileRoute('/_app/rift/meta')({
  staticData: { domain: 'rift' },
  validateSearch: (search: Record<string, unknown>): Search => {
    const result: Search = {}
    if (typeof search.patch === 'string' && /^\d+\.\d+$/.test(search.patch))
      result.patch = search.patch
    if (typeof search.tier === 'string' && (RANK_TIERS as readonly string[]).includes(search.tier))
      result.tier = search.tier as RankTier
    if (typeof search.role === 'string' && (ROLES as readonly string[]).includes(search.role))
      result.role = search.role as Role
    if (VIEWS.some(view => view.value === search.vue)) result.vue = search.vue as View
    return result
  },
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps }) => {
    const { vue, ...filter } = deps
    return prefetchRift(context.queryClient, scope => [
      vue === 'patchs' ? riftQueries.patches(scope) : riftQueries.meta(scope, filter),
    ])
  },
  component: MetaPage,
})

const control = css({ minH: '11' })

const WEATHER_FR = {
  rising: 'En hausse',
  falling: 'En baisse',
  stable: 'Stable',
  'insufficient-sample': 'Volume insuffisant',
} as const

function MetaPage() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const { vue = 'observatoire', ...filter } = search
  const scope = useRiftScope()
  const meta = useQuery({ ...riftQueries.meta(scope, filter), enabled: vue !== 'patchs' })
  const patches = useQuery({ ...riftQueries.patches(scope), enabled: vue === 'patchs' })

  return (
    <>
      <styled.header display="grid" gap="3">
        <h1 className={pageTitle}>Meta Observatory</h1>
        <Method label="Source des données">
          <p>
            Statistiques calculées uniquement sur la population collectée ou synthétique de
            RIFT//OS. Aucune donnée de site tiers.
          </p>
        </Method>
        <SegmentedControl
          aria-label="Vue de la méta"
          value={vue}
          onChange={next => void navigate({ search: previous => ({ ...previous, vue: next }) })}
          options={[...VIEWS]}
        />
      </styled.header>
      {vue === 'patchs' ? (
        <QueryView query={patches} label="Patchs">
          {data => <Patches data={data} />}
        </QueryView>
      ) : (
        <QueryView query={meta} label="Méta">
          {data => (
            <MetaView
              data={data}
              view={vue}
              onFilter={next => void navigate({ search: previous => ({ ...previous, ...next }) })}
            />
          )}
        </QueryView>
      )}
    </>
  )
}

function MetaView({
  data,
  view,
  onFilter,
}: {
  data: RiftMeta
  view: View
  onFilter: (next: Partial<Search>) => void
}) {
  return (
    <>
      <SourceLine provenance={data.provenance} source={data.source} />
      <styled.form
        display="flex"
        flexWrap="wrap"
        gap="3"
        onSubmit={event => event.preventDefault()}
      >
        <styled.label display="grid" gap="1" textStyle="xs">
          Patch
          <select
            className={control}
            value={data.patch ?? ''}
            onChange={event => onFilter({ patch: event.target.value || undefined })}
          >
            {data.patches.map(patch => (
              <option key={patch} value={patch}>
                {patch}
              </option>
            ))}
          </select>
        </styled.label>
        <styled.label display="grid" gap="1" textStyle="xs">
          Rang
          <select
            className={control}
            value={data.filter.rankTier ?? ''}
            onChange={event =>
              onFilter({ tier: (event.target.value || undefined) as RankTier | undefined })
            }
          >
            <option value="">Tous</option>
            {data.tiers.map(tier => (
              <option key={tier} value={tier}>
                {tierLabel(tier)}
              </option>
            ))}
          </select>
        </styled.label>
        <styled.label display="grid" gap="1" textStyle="xs">
          Rôle
          <select
            className={control}
            value={data.filter.role ?? ''}
            onChange={event =>
              onFilter({ role: (event.target.value || undefined) as Role | undefined })
            }
          >
            <option value="">Tous</option>
            {ROLES.map(role => (
              <option key={role} value={role}>
                {ROLE_FR[role]}
              </option>
            ))}
          </select>
        </styled.label>
      </styled.form>

      {view === 'observatoire' ? (
        <Section id="rift-meta-table" title={`Patch ${data.patch ?? 'n/d'}`}>
          <div className={tableWrap}>
            <table className={table}>
              <caption className={srOnly}>Champions du patch</caption>
              <thead>
                <tr>
                  <th scope="col">Champion</th>
                  <th scope="col">Rôle</th>
                  <th scope="col" data-num="">
                    Parties
                  </th>
                  <th scope="col" data-num="">
                    Pick
                  </th>
                  <th scope="col">Victoires</th>
                </tr>
              </thead>
              <tbody>
                {data.table.map(row => (
                  <tr key={`${row.championId}-${row.role}`}>
                    <td>
                      <Link
                        to="/rift/champions/$championId"
                        params={{ championId: String(row.championId) }}
                        className={linkStyle}
                      >
                        {row.name}
                      </Link>
                    </td>
                    <td>{ROLE_FR[row.role]}</td>
                    <td data-num="">{row.games}</td>
                    <td data-num="">{fmtPct(row.pickRate)}</td>
                    <td>
                      {row.status === 'ok' && enoughSample(row.games) ? (
                        <styled.div
                          display="grid"
                          gridTemplateColumns="1fr 3rem"
                          gap="2"
                          alignItems="center"
                          minW="40"
                        >
                          <IntervalBar
                            value={row.winRate}
                            low={row.wilson.low}
                            high={row.wilson.high}
                            label={row.name}
                          />
                          <span className={mono}>{fmtPct(row.winRate)}</span>
                        </styled.div>
                      ) : (
                        <SampleNote n={row.games} status="insufficient-sample" />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data.anomalies.length > 0 ? (
            <Disclaimer>
              Anomalies :{' '}
              {data.anomalies
                .map(
                  anomaly =>
                    `${anomaly.name} sur ${anomaly.patch} (${fmtPct(anomaly.winRate)} contre ${fmtPct(anomaly.baseline)})`
                )
                .join(', ')}
              .
            </Disclaimer>
          ) : null}
          <Method>
            <p>Anomalie : |z| supérieur ou égal à 3, au moins 50 parties.</p>
          </Method>
        </Section>
      ) : null}

      {view === 'meteo' ? (
        <Section
          id="rift-weather"
          title={`Meta Weather ${data.previousPatch ?? ''} vers ${data.patch ?? ''}`}
        >
          {data.weather ? (
            <>
              <div className={tableWrap}>
                <table className={table}>
                  <caption className={srOnly}>Météo de la méta</caption>
                  <thead>
                    <tr>
                      <th scope="col">Champion</th>
                      <th scope="col">Tendance</th>
                      <th scope="col" data-num="">
                        Variation
                      </th>
                      <th scope="col" data-num="">
                        n
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.weather.rows.slice(0, 25).map(row => (
                      <tr key={`${row.championId}-${row.role}`}>
                        <td>{row.name}</td>
                        <td>
                          <styled.span
                            color={
                              row.label === 'rising'
                                ? 'positive'
                                : row.label === 'falling'
                                  ? 'negative'
                                  : 'muted.foreground'
                            }
                          >
                            {WEATHER_FR[row.label]}
                          </styled.span>
                        </td>
                        <td data-num="">
                          <Guarded n={Math.min(row.previous.games, row.current.games)}>
                            {fmtPoints(row.winRateChange.difference)}
                          </Guarded>
                        </td>
                        <td data-num="">
                          {row.previous.games} et {row.current.games}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Method>
                <p>{data.weather.method}</p>
              </Method>
            </>
          ) : (
            <styled.p textStyle="sm" color="muted.foreground">
              Pas de patch précédent à comparer.
            </styled.p>
          )}
        </Section>
      ) : null}

      {view === 'genome' ? (
        <Section id="rift-genome" title="Meta Genome">
          <div className={tableWrap}>
            <table className={table}>
              <caption className={srOnly}>Génome de la méta par patch</caption>
              <thead>
                <tr>
                  <th scope="col">Dimension</th>
                  {data.genome.patches.map(patch => (
                    <th key={patch.patch} scope="col" data-num="">
                      {patch.patch}
                    </th>
                  ))}
                  <th scope="col">Tendance</th>
                </tr>
              </thead>
              <tbody>
                {data.genome.features.map((feature, index) => {
                  const values = data.genome.patches.map(patch => patch.vector[index] ?? 0)
                  return (
                    <tr key={feature}>
                      <td>{feature}</td>
                      {values.map((value, valueIndex) => (
                        <td
                          key={data.genome.patches[valueIndex]?.patch}
                          data-num=""
                          style={{
                            color:
                              value > 0.05
                                ? token('colors.positive')
                                : value < -0.05
                                  ? token('colors.negative')
                                  : undefined,
                          }}
                        >
                          {value > 0 ? '+' : ''}
                          {value.toFixed(2)}
                        </td>
                      ))}
                      <td>
                        <styled.div w="28">
                          <Sparkline
                            values={values}
                            label={`${feature} par patch`}
                            width={112}
                            height={22}
                            zeroLine
                          />
                        </styled.div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <Method>
            <p>
              Valeurs en écarts-types entre champions. Dimensions qui se recouvrent : un champion
              contribue à toutes. Lecture descriptive, pas causale.
            </p>
          </Method>
        </Section>
      ) : null}
    </>
  )
}

function Patches({ data }: { data: RiftPatches }) {
  return (
    <>
      <SourceLine provenance={data.provenance} source={data.source} />
      <Section id="rift-shockwave" title="Patch Shockwave">
        <styled.div
          display="grid"
          gap="6"
          gridTemplateColumns={{ base: '1fr', lg: 'repeat(2, minmax(0, 1fr))' }}
        >
          {data.shockwaves.map(wave => (
            <styled.div key={wave.post} display="grid" gap="2">
              <styled.p fontWeight="medium">
                {wave.pre} vers {wave.post}
              </styled.p>
              <styled.ul display="grid" gap="1.5">
                {wave.champions.slice(0, 6).map(impact => (
                  <styled.li
                    key={impact.championId}
                    display="grid"
                    gridTemplateColumns="8rem 1fr"
                    gap="2"
                    textStyle="sm"
                    alignItems="center"
                  >
                    <span>{impact.name}</span>
                    <styled.span
                      textStyle="xs"
                      className={mono}
                      color={impact.winRate.difference >= 0 ? 'positive' : 'negative'}
                    >
                      <Guarded n={Math.min(impact.winRate.n1, impact.winRate.n2)}>
                        {fmtPoints(impact.winRate.difference)}
                      </Guarded>
                    </styled.span>
                  </styled.li>
                ))}
              </styled.ul>
            </styled.div>
          ))}
        </styled.div>
      </Section>
      <Section id="rift-personal-patch" title="Personal Patch Impact">
        <div className={tableWrap}>
          <table className={table}>
            <caption className={srOnly}>Impact personnel des patchs</caption>
            <thead>
              <tr>
                <th scope="col">Passage</th>
                <th scope="col">Victoires</th>
                {data.personal[0]?.metrics.map(metric => (
                  <th key={metric.id} scope="col">
                    {metric.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.personal.map(impact => (
                <tr key={impact.postPatch}>
                  <td>
                    {impact.prePatch} vers {impact.postPatch}
                  </td>
                  <td>
                    {impact.winRate.status === 'ok' ? (
                      <styled.span className={mono} textStyle="xs">
                        {fmtPoints(impact.winRate.difference)}
                      </styled.span>
                    ) : (
                      <SampleNote
                        n={Math.min(impact.winRate.n1, impact.winRate.n2)}
                        status="insufficient-sample"
                      />
                    )}
                  </td>
                  {impact.metrics.map(metric => (
                    <td key={metric.id}>
                      <styled.span className={mono} textStyle="xs">
                        {metric.comparison.status === 'ok'
                          ? fmtDec(metric.comparison.difference)
                          : 'échantillon insuffisant'}
                      </styled.span>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Method label="Limites">
          <p>{data.personal[0]?.limits.join(' ')}</p>
        </Method>
      </Section>
      <Section id="rift-patch-time-machine" title="Patch Time Machine">
        <styled.div
          display="grid"
          gap="5"
          gridTemplateColumns={{ base: '1fr', md: 'repeat(3, minmax(0, 1fr))' }}
        >
          {(
            [
              [
                'Victoires',
                data.personalTimeMachine.winRate,
                (value: number | null) => fmtPct(value),
              ],
              [
                'CS par minute',
                data.personalTimeMachine.csPerMin,
                (value: number | null) => fmtDec(value),
              ],
              [
                'Or à 15 min',
                data.personalTimeMachine.goldDiff15,
                (value: number | null) => fmtDec(value),
              ],
            ] as const
          ).map(([label, series, format]) => (
            <styled.div key={label} display="grid" gap="2">
              <styled.p textStyle="sm" fontWeight="medium">
                {label}
              </styled.p>
              <Sparkline values={series.map(point => point.value)} label={`${label} par patch`} />
              <styled.ul textStyle="xs" className={mono} display="grid" gap="0.5">
                {series.map(point => (
                  <li key={point.patch}>
                    {point.patch} :{' '}
                    {label === 'Victoires' && !enoughSample(point.n) ? (
                      <Guarded n={point.n}>{null}</Guarded>
                    ) : (
                      format(point.value)
                    )}
                    , n = {point.n}
                  </li>
                ))}
              </styled.ul>
            </styled.div>
          ))}
        </styled.div>
      </Section>
    </>
  )
}
