import { championName } from '@finance-os/rift/static'
import { styled } from '@finance-os/styled-system/jsx'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { lazy, useMemo, useState } from 'react'
import {
  ownerSettingsQuery,
  prefetchRift,
  type RiftDuo,
  riftQueries,
  useRiftScope,
} from '@/domains/rift/api'
import {
  Disclaimer,
  eyebrow,
  IntervalBar,
  mono,
  QueryView,
  SampleNote,
  Section,
  SourceLine,
  table,
  tableWrap,
} from '@/domains/rift/components/primitives'
import { duoConstellation } from '@/domains/rift/duo-model'
import { fmtInterval, fmtPct } from '@/domains/rift/format'
import { SceneFrame } from '@/domains/rift/scenes/scene-frame'
import { authMeQueryOptions } from '@/features/auth-query-options'

/** L-22 Duo Constellation: consented duo data only, from `GET /rift/duo`. */
const LazyDuoConstellation = lazy(() => import('@/domains/rift/duo-constellation-scene'))

export const Route = createFileRoute('/_app/rift/duo')({
  staticData: { domain: 'rift' },
  loader: ({ context }) => prefetchRift(context.queryClient, scope => [riftQueries.duo(scope)]),
  component: DuoPage,
})

function DuoPage() {
  const scope = useRiftScope()
  const duo = useQuery(riftQueries.duo(scope))
  return (
    <>
      <styled.header display="grid" gap="3">
        <span className={eyebrow}>Duo Intelligence</span>
        <styled.h1 textStyle="3xl" fontWeight="semibold" letterSpacing="tight">
          Constellation duo
        </styled.h1>
        <styled.p textStyle="sm" color="muted.foreground">
          Deux structures liées, une par joueur. Seuls les partenaires qui ont donné leur
          consentement apparaissent.
        </styled.p>
      </styled.header>
      <QueryView query={duo} label="Constellation duo">
        {data => <Duo data={data} />}
      </QueryView>
    </>
  )
}

function ConsentState({ data, isOwner }: { data: RiftDuo; isOwner: boolean }) {
  const settings = useQuery(ownerSettingsQuery(isOwner))
  const consents = settings.data?.duoConsents ?? []
  return (
    <styled.div display="grid" gap="1" data-consent={data.consentRequired ? 'required' : 'unknown'}>
      <styled.span textStyle="sm" fontWeight="medium">
        Consentement : requis et enregistré pour chaque partenaire affiché
      </styled.span>
      {data.provenance === 'showcase' ? (
        <styled.span textStyle="xs" color="muted.foreground">
          Vitrine synthétique : partenaire fictif, consentement simulé. Un coéquipier sans
          consentement n’est jamais montré.
        </styled.span>
      ) : null}
      {isOwner && consents.length > 0 ? (
        <styled.ul textStyle="xs" color="muted.foreground">
          {consents.map(consent => (
            <li key={consent.id}>
              {consent.label} : consentement enregistré le {consent.consentRecordedAt.slice(0, 10)}
            </li>
          ))}
        </styled.ul>
      ) : null}
    </styled.div>
  )
}

function Duo({ data }: { data: RiftDuo }) {
  const auth = useQuery(authMeQueryOptions())
  const isOwner = auth.data?.mode === 'admin'
  const [partnerIndex, setPartnerIndex] = useState(0)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const partner = data.partners[partnerIndex] ?? data.partners[0]
  const constellation = useMemo(() => duoConstellation(partner?.championPairs ?? []), [partner])
  const selected = constellation.links.find(link => link.id === selectedId) ?? null

  if (!partner) {
    return (
      <Section title="Aucun duo">
        <SourceLine provenance={data.provenance} source={data.source} />
        <ConsentState data={data} isOwner={isOwner} />
        <styled.p textStyle="sm">Aucun partenaire avec consentement enregistré.</styled.p>
      </Section>
    )
  }

  const pairsTable = (
    <div className={tableWrap}>
      <table className={table}>
        <thead>
          <tr>
            <th>Paire de champions</th>
            <th>Parties</th>
            <th>Victoires</th>
          </tr>
        </thead>
        <tbody>
          {partner.championPairs.map(pair => {
            const id = `${pair.ownChampionId}-${pair.partnerChampionId}`
            return (
              <tr key={id} data-selected={id === selectedId || undefined}>
                <td>
                  <styled.button
                    type="button"
                    minH="11"
                    textAlign="left"
                    textDecoration={id === selectedId ? 'underline' : 'none'}
                    onClick={() => setSelectedId(id)}
                  >
                    {pair.name}
                  </styled.button>
                </td>
                <td className={mono}>{pair.games}</td>
                <td className={mono}>{fmtPct(pair.games === 0 ? null : pair.wins / pair.games)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )

  return (
    <>
      <Section title={partner.partnerLabel} kicker="Partenaire consentant">
        <SourceLine provenance={data.provenance} source={data.source} />
        <ConsentState data={data} isOwner={isOwner} />
        {data.partners.length > 1 ? (
          <styled.div display="flex" gap="2" flexWrap="wrap" role="group" aria-label="Partenaires">
            {data.partners.map((item, index) => (
              <styled.button
                key={item.partnerLabel}
                type="button"
                minH="11"
                px="3"
                rounded="control"
                borderWidth="1px"
                aria-pressed={index === partnerIndex}
                onClick={() => setPartnerIndex(index)}
              >
                {item.partnerLabel}
              </styled.button>
            ))}
          </styled.div>
        ) : null}
        <styled.div display="grid" gap="2">
          <styled.p textStyle="sm">
            Ensemble : {fmtPct(partner.winRate)} de victoires sur {partner.games} parties, sans ce
            partenaire : {fmtPct(partner.withoutPartner.winRate)} sur {partner.withoutPartner.games}
            .
          </styled.p>
          {partner.wilson ? (
            <IntervalBar
              value={partner.winRate}
              low={partner.wilson.low}
              high={partner.wilson.high}
              reference={partner.withoutPartner.winRate}
              label={`Intervalle de Wilson ${fmtInterval(partner.wilson)}`}
            />
          ) : null}
          <SampleNote n={partner.games} />
        </styled.div>
      </Section>
      <Section title="Constellation" kicker="Deux structures liées">
        <SceneFrame
          Scene={LazyDuoConstellation}
          props={{
            satellites: constellation.satellites,
            links: constellation.links,
            bridgeGames: partner.games,
            selectedId,
            onSelect: setSelectedId,
          }}
          fallback={pairsTable}
          label="Constellation duo"
          height={420}
        />
        <styled.ul display="flex" flexWrap="wrap" gap="4" textStyle="xs" color="muted.foreground">
          <li>Étoile gauche : vous, étoile droite : le partenaire</li>
          <li>Satellites : champions joués ensemble, taille selon les parties</li>
          <li>
            Liens : une paire de champions, épaisseur selon les parties, éclat selon le taux de
            victoire
          </li>
          <li>Pont central : les parties en duo</li>
        </styled.ul>
        <styled.p aria-live="polite" textStyle="sm">
          {selected
            ? `${selected.name} : ${selected.games} parties, ${fmtPct(selected.winRate)} de victoires (${championName(Number(selected.id.split('-')[0]))} avec ${championName(Number(selected.id.split('-')[1]))}).`
            : 'Choisissez un lien ou une ligne du tableau.'}
        </styled.p>
        {pairsTable}
        <Disclaimer>
          Analyse après les parties uniquement. Aucune donnée d’un joueur sans consentement.
        </Disclaimer>
      </Section>
    </>
  )
}
