import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { prefetchRift, type RiftGame, riftQueries, useRiftScope } from '@/domains/rift/api'
import { BandChart } from '@/domains/rift/components/charts'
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
} from '@/domains/rift/components/primitives'
import { fmtInterval, fmtPct, tierLabel } from '@/domains/rift/format'

type Search = { match?: string | undefined; minute?: number | undefined }

export const Route = createFileRoute('/_app/rift/multivers')({
  staticData: { domain: 'rift' },
  validateSearch: (search: Record<string, unknown>): Search => {
    const result: Search = {}
    if (typeof search.match === 'string' && /^[A-Za-z0-9_]{3,40}$/.test(search.match))
      result.match = search.match
    const minute = Number(search.minute)
    if (Number.isInteger(minute) && minute >= 3 && minute <= 30) result.minute = minute
    return result
  },
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps: { match, minute } }) =>
    prefetchRift(context.queryClient, scope => [
      match ? riftQueries.game(scope, match, minute ?? 10) : riftQueries.overview(scope),
    ]),
  component: MultiversePage,
})

function MultiversePage() {
  const search = Route.useSearch()
  const scope = useRiftScope()
  const overview = useQuery({ ...riftQueries.overview(scope), enabled: !search.match })
  const matchId = search.match ?? overview.data?.recent[0]?.matchId
  const minute = search.minute ?? 10
  const game = useQuery({
    ...riftQueries.game(scope, matchId ?? '', minute),
    enabled: Boolean(matchId),
  })
  if (!matchId) {
    return (
      <QueryView query={overview} label="Multivers">
        {() => <styled.p textStyle="sm">Aucune partie disponible.</styled.p>}
      </QueryView>
    )
  }
  return (
    <QueryView query={game} label="Multivers">
      {data => <Multiverse data={data} minute={minute} />}
    </QueryView>
  )
}

type Branch = RiftGame['multiverse']['root']

function BranchNode({ branch, depth }: { branch: Branch; depth: number }) {
  return (
    <styled.li
      display="grid"
      gap="2"
      pl={depth === 0 ? '0' : '5'}
      borderLeftWidth={depth === 0 ? '0' : '1px'}
      borderColor="border"
    >
      <styled.div
        display="grid"
        gridTemplateColumns={{ base: '1fr', md: 'minmax(0, 1.4fr) minmax(8rem, 1fr) 7rem' }}
        gap="3"
        alignItems="center"
      >
        <styled.span textStyle="sm" fontWeight={depth === 0 ? 'semibold' : 'normal'}>
          {branch.label}
        </styled.span>
        {branch.status === 'ok' && branch.winRate !== null ? (
          <IntervalBar
            value={branch.winRate}
            low={branch.wilson.low}
            high={branch.wilson.high}
            label={branch.label}
          />
        ) : (
          <SampleNote n={branch.n} status="insufficient-sample" />
        )}
        <styled.span textStyle="xs" className={mono}>
          {fmtPct(branch.winRate)} (n = {branch.n})
        </styled.span>
      </styled.div>
      {branch.children.length > 0 ? (
        <styled.ul display="grid" gap="3">
          {branch.children.map(child => (
            <BranchNode key={child.id} branch={child} depth={depth + 1} />
          ))}
        </styled.ul>
      ) : null}
    </styled.li>
  )
}

function Multiverse({ data, minute }: { data: RiftGame; minute: number }) {
  const navigate = useNavigate({ from: Route.fullPath })
  const twin = data.twin
  return (
    <>
      <styled.header display="grid" gap="3">
        <span className={eyebrow}>Twin et multivers</span>
        <styled.h1 textStyle="3xl" fontWeight="semibold" letterSpacing="tight">
          {data.game.championName} à {minute} min
        </styled.h1>
        <SourceLine provenance={data.provenance} source={data.source} />
        <styled.label display="grid" gap="1" textStyle="sm" maxW="md">
          Minute de comparaison : {minute}
          <input
            type="range"
            min={3}
            max={Math.min(30, Math.floor(data.game.durationMin) - 2)}
            value={minute}
            onChange={event =>
              void navigate({
                search: previous => ({
                  ...previous,
                  match: data.game.matchId,
                  minute: Number(event.target.value),
                }),
              })
            }
          />
        </styled.label>
        <Link
          to="/rift/parties/$matchId"
          params={{ matchId: data.game.matchId }}
          className={linkStyle}
        >
          Revoir la partie dans le Replay Lab
        </Link>
      </styled.header>

      <Section
        id="rift-twin-universe"
        title="Twin Universe"
        kicker="Courants des parties comparables"
      >
        {twin.status === 'ok' ? (
          <>
            <styled.dl
              display="grid"
              gap="4"
              gridTemplateColumns={{
                base: 'repeat(2, minmax(0, 1fr))',
                md: 'repeat(4, minmax(0, 1fr))',
              }}
            >
              <div>
                <dt className={eyebrow}>Jumeaux</dt>
                <styled.dd className={mono} textStyle="xl">
                  {twin.n}
                </styled.dd>
              </div>
              <div>
                <dt className={eyebrow}>Niveau d’appariement</dt>
                <styled.dd textStyle="sm">
                  {twin.matchLevel === 'champion'
                    ? 'Même champion'
                    : twin.matchLevel === 'class'
                      ? 'Même classe'
                      : 'Même rôle'}
                </styled.dd>
              </div>
              <div>
                <dt className={eyebrow}>Victoires des jumeaux</dt>
                <styled.dd className={mono} textStyle="xl">
                  {fmtPct(twin.winRate)}
                </styled.dd>
                <styled.dd textStyle="xs" color="muted.foreground">
                  IC {fmtInterval(twin.wilson)}
                </styled.dd>
              </div>
              <div>
                <dt className={eyebrow}>Votre état</dt>
                <styled.dd textStyle="sm" className={mono}>
                  Or {twin.state?.goldDiff ?? 'n/d'}, XP {twin.state?.xpDiff ?? 'n/d'}, bilan{' '}
                  {twin.state?.killBalance ?? 'n/d'}
                </styled.dd>
              </div>
            </styled.dl>
            <BandChart
              bands={twin.goldBands}
              actual={twin.actualGold}
              label="Écart d’or de lane des jumeaux après la minute choisie"
            />
            <styled.div
              display="grid"
              gap="2"
              gridTemplateColumns={{ base: '1fr', md: '1fr 1fr' }}
              textStyle="xs"
              color="muted.foreground"
            >
              <p>
                Patchs des jumeaux :{' '}
                {Object.entries(twin.context.twinPatches)
                  .map(([patch, count]) => `${patch} (${count})`)
                  .join(', ')}
                . Votre patch : {twin.context.targetPatch}.
              </p>
              <p>
                Rangs des jumeaux :{' '}
                {Object.entries(twin.context.twinTiers)
                  .map(([tier, count]) => `${tierLabel(tier)} (${count})`)
                  .join(', ')}
                . Votre rang : {tierLabel(twin.context.targetTier)}.
              </p>
            </styled.div>
          </>
        ) : (
          <SampleNote n={twin.n} status="insufficient-sample" />
        )}
        <Disclaimer>
          {twin.method} {twin.limits.join(' ')}
        </Disclaimer>
      </Section>

      <Section
        id="rift-decision-forest"
        title="Decision Forest"
        kicker="Alternative Reality Lab, observationnel"
      >
        <Disclaimer className={css({ fontWeight: 'medium' })}>
          {data.multiverse.disclaimer}
        </Disclaimer>
        <styled.ul display="grid" gap="4">
          <BranchNode branch={data.multiverse.root} depth={0} />
        </styled.ul>
      </Section>
    </>
  )
}
