import { styled } from '@finance-os/styled-system/jsx'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute, Link, notFound } from '@tanstack/react-router'
import { prefetchRift, type RiftChampion, riftQueries, useRiftScope } from '@/domains/rift/api'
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
import { fmtDec, fmtPct } from '@/domains/rift/format'

export const Route = createFileRoute('/_app/rift/champions/$championId')({
  staticData: { domain: 'rift' },
  params: {
    parse: params => {
      const championId = Number(params.championId)
      if (!Number.isSafeInteger(championId) || championId <= 0) throw notFound()
      return { championId: String(championId) }
    },
    stringify: params => ({ championId: params.championId }),
  },
  loader: ({ context, params }) =>
    prefetchRift(context.queryClient, scope => [
      riftQueries.champion(scope, Number(params.championId)),
    ]),
  component: ChampionPage,
})

function ChampionPage() {
  const { championId } = Route.useParams()
  const scope = useRiftScope()
  const champion = useQuery(riftQueries.champion(scope, Number(championId)))
  return (
    <QueryView query={champion} label="Champion">
      {data => <Champion data={data} />}
    </QueryView>
  )
}

function PairTable({
  rows,
  caption,
  emptyLabel,
}: {
  rows: RiftChampion['matchups']
  caption: string
  emptyLabel: string
}) {
  if (rows.length === 0)
    return (
      <styled.p textStyle="sm" color="muted.foreground">
        {emptyLabel}
      </styled.p>
    )
  return (
    <div className={tableWrap}>
      <table className={table}>
        <caption className={srOnly}>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Champion</th>
            <th scope="col" data-num="">
              n
            </th>
            <th scope="col">Taux réduit (a priori 20) et IC</th>
            <th scope="col" data-num="">
              Brut
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.otherChampionId}>
              <td>
                <Link
                  to="/rift/champions/$championId"
                  params={{ championId: String(row.otherChampionId) }}
                  className={linkStyle}
                >
                  {row.otherName}
                </Link>
              </td>
              <td data-num="">{row.n}</td>
              <td>
                {row.status === 'ok' ? (
                  <IntervalBar
                    value={row.posterior.mean}
                    low={row.posterior.low}
                    high={row.posterior.high}
                    label="Taux réduit"
                  />
                ) : (
                  <SampleNote n={row.n} status="insufficient-sample" />
                )}
              </td>
              <td data-num="">{fmtPct(row.winRate)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Champion({ data }: { data: RiftChampion }) {
  return (
    <>
      <styled.header display="grid" gap="3">
        <span className={eyebrow}>Champion</span>
        <styled.h1 textStyle="3xl" fontWeight="semibold" letterSpacing="tight">
          {data.name}
        </styled.h1>
        <SourceLine provenance={data.provenance} source={data.source} />
      </styled.header>

      <Section id="rift-champion-profile" title="Profil de référence" kicker="Champion DNA">
        {data.profile ? (
          <styled.dl
            display="grid"
            gap="4"
            gridTemplateColumns={{
              base: 'repeat(2, minmax(0, 1fr))',
              md: 'repeat(3, minmax(0, 1fr))',
              xl: 'repeat(5, minmax(0, 1fr))',
            }}
          >
            {Object.entries(data.profile.raw).map(([feature, value]) => (
              <styled.div key={feature} display="grid" gap="1">
                <dt className={eyebrow}>{FEATURE_FR[feature] ?? feature}</dt>
                <styled.dd className={mono}>
                  {PERCENT_FEATURES.has(feature) ? fmtPct(value) : fmtDec(value)}
                </styled.dd>
              </styled.div>
            ))}
          </styled.dl>
        ) : (
          <SampleNote n={0} status="insufficient-sample" />
        )}
        <styled.p textStyle="sm">
          Profils proches :{' '}
          {data.similar.map(item => `${item.name} (${fmtPct(item.similarity)})`).join(', ') ||
            'n/d'}
        </styled.p>
        {data.personal ? (
          <styled.p textStyle="sm" className={mono}>
            Vous : {data.personal.games} parties, {fmtPct(data.personal.winRate)} de victoires, KDA{' '}
            {fmtDec(data.personal.kda)}
          </styled.p>
        ) : null}
      </Section>

      <styled.div display="grid" gap="8" gridTemplateColumns={{ base: '1fr', lg: '1fr 1fr' }}>
        <Section
          id="rift-champion-matchups"
          title="Matchups (population)"
          kicker="Wilson et réduction bayésienne"
        >
          <PairTable
            rows={data.matchups}
            caption="Matchups de la population"
            emptyLabel="Aucun matchup observé."
          />
        </Section>
        <Section
          id="rift-champion-personal"
          title="Vos matchups"
          kicker="Au moins 5 parties pour un taux"
        >
          <PairTable
            rows={data.personalMatchups}
            caption="Vos matchups"
            emptyLabel="Aucune partie personnelle sur ce champion."
          />
        </Section>
      </styled.div>

      {data.synergies.length > 0 ? (
        <Section id="rift-champion-synergy" title="Synergies de bot lane" kicker="Population">
          <PairTable
            rows={data.synergies}
            caption="Synergies"
            emptyLabel="Aucune synergie observée."
          />
        </Section>
      ) : null}

      <Section
        id="rift-champion-builds"
        title="Build Explorer"
        kicker="Trois premiers objets hors bottes et rune clé"
      >
        <div className={tableWrap}>
          <table className={table}>
            <caption className={srOnly}>Builds observés</caption>
            <thead>
              <tr>
                <th scope="col">Build</th>
                <th scope="col">Rune clé</th>
                <th scope="col" data-num="">
                  n
                </th>
                <th scope="col">Taux réduit et IC</th>
              </tr>
            </thead>
            <tbody>
              {data.builds.map(build => (
                <tr key={build.key}>
                  <td>{build.items.map(item => item.name).join(', ')}</td>
                  <td>{build.keystone?.name ?? 'n/d'}</td>
                  <td data-num="">{build.n}</td>
                  <td>
                    {build.status === 'ok' ? (
                      <IntervalBar
                        value={build.posterior.mean}
                        low={build.posterior.low}
                        high={build.posterior.high}
                        label="Taux de victoire du build"
                      />
                    ) : (
                      <SampleNote n={build.n} status="insufficient-sample" />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section
        id="rift-champion-time-machine"
        title="Patch Time Machine"
        kicker="Taux de victoire par patch, IC 95 %"
      >
        <styled.div display="grid" gap="6" gridTemplateColumns={{ base: '1fr', md: '1fr 1fr' }}>
          <styled.div display="grid" gap="2">
            <styled.p textStyle="sm" fontWeight="medium">
              Population
            </styled.p>
            <Sparkline
              values={data.timeMachine.map(point => point.value)}
              label="Taux de victoire de la population par patch"
            />
            <styled.ul display="grid" gap="1" textStyle="xs" className={mono}>
              {data.timeMachine.map(point => (
                <li key={point.patch}>
                  {point.patch} : {fmtPct(point.value)} (n = {point.n})
                </li>
              ))}
            </styled.ul>
          </styled.div>
          <styled.div display="grid" gap="2">
            <styled.p textStyle="sm" fontWeight="medium">
              Vous
            </styled.p>
            <styled.ul display="grid" gap="1" textStyle="xs" className={mono}>
              {data.personalTimeMachine.map(point => (
                <li key={point.patch}>
                  {point.patch} :{' '}
                  {point.status === 'ok' ? fmtPct(point.value) : 'échantillon insuffisant'} (n ={' '}
                  {point.n})
                </li>
              ))}
            </styled.ul>
          </styled.div>
        </styled.div>
        <Disclaimer>
          Une variation entre patchs est observationnelle : le pool adverse et la méta changent
          aussi.
        </Disclaimer>
      </Section>
    </>
  )
}

const PERCENT_FEATURES = new Set([
  'damageShare',
  'damageTakenShare',
  'killParticipation',
  'objectiveParticipation',
  'lateGame',
])

const FEATURE_FR: Record<string, string> = {
  damageShare: 'Part des dégâts (%)',
  damageTakenShare: 'Dégâts subis (%)',
  killParticipation: 'Participation (%)',
  csPerMin: 'CS par minute',
  visionPerMin: 'Vision par minute',
  objectiveParticipation: 'Objectifs (%)',
  early: 'Or à 10 min',
  deathsPer10: 'Morts par 10 min',
  lateGame: 'Victoires après 30 min (%)',
}
