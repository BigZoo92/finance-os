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
  enoughSample,
  Guarded,
  IntervalBar,
  mono,
  QueryView,
  Section,
  SourceLine,
  table,
  tableWrap,
  pageTitle,
} from '@/domains/rift/components/primitives'
import { duoConstellation } from '@/domains/rift/duo-model'
import { fmtInterval, fmtPct } from '@/domains/rift/format'
import { type LegendItem, SceneFrame } from '@/domains/rift/scenes/scene-frame'
import { authMeQueryOptions } from '@/features/auth-query-options'

/** L-22 Duo Constellation: consented duo data only, from `GET /rift/duo`. */
const LazyDuoConstellation = lazy(() => import('@/domains/rift/duo-constellation-scene'))

const DUO_LEGEND: LegendItem[] = [
  { kind: 'dot', tone: 'accent', label: 'Étoiles : vous et le partenaire' },
  { kind: 'size', tone: 'foreground', label: 'Satellite : un champion, taille selon les parties' },
  { kind: 'line', tone: 'accent', label: 'Lien lumineux : taux de victoire, 10 parties ou plus' },
  { kind: 'faded', tone: 'muted', label: 'Lien pâle : moins de 10 parties' },
]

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
        <h1 className={pageTitle}>Constellation duo</h1>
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
                <td className={mono}>
                  <Guarded n={pair.games}>{fmtPct(pair.wins / pair.games)}</Guarded>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )

  return (
    <>
      <Section title={partner.partnerLabel}>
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
          <styled.div display="flex" flexWrap="wrap" gap="6" alignItems="baseline">
            <styled.div display="grid" gap="0.5">
              <styled.span textStyle="3xl" fontWeight="semibold" className={mono}>
                <Guarded n={partner.games}>{fmtPct(partner.winRate)}</Guarded>
              </styled.span>
              <styled.span textStyle="xs" color="muted.foreground">
                ensemble, {partner.games} parties
              </styled.span>
            </styled.div>
            <styled.div display="grid" gap="0.5">
              <styled.span textStyle="lg" className={mono} color="muted.foreground">
                <Guarded n={partner.withoutPartner.games}>
                  {fmtPct(partner.withoutPartner.winRate)}
                </Guarded>
              </styled.span>
              <styled.span textStyle="xs" color="muted.foreground">
                sans ce partenaire, {partner.withoutPartner.games} parties
              </styled.span>
            </styled.div>
          </styled.div>
          {partner.wilson && enoughSample(partner.games) ? (
            <IntervalBar
              value={partner.winRate}
              low={partner.wilson.low}
              high={partner.wilson.high}
              reference={
                enoughSample(partner.withoutPartner.games) ? partner.withoutPartner.winRate : null
              }
              label={`Intervalle de Wilson ${fmtInterval(partner.wilson)}`}
            />
          ) : null}
        </styled.div>
      </Section>
      <Section title="Constellation">
        <SceneFrame
          Scene={LazyDuoConstellation}
          props={{
            satellites: constellation.satellites,
            links: constellation.links,
            bridgeGames: partner.games,
            partnerLabel: partner.partnerLabel,
            selectedId,
            onSelect: setSelectedId,
          }}
          fallback={pairsTable}
          label="Constellation duo"
          question="Avec quelles paires de champions gagnez-vous ensemble ?"
          legend={DUO_LEGEND}
          height={440}
        />
        <styled.p aria-live="polite" textStyle="sm">
          {selected
            ? `${selected.name} : ${selected.games} parties, ${enoughSample(selected.games) ? `${fmtPct(selected.winRate)} de victoires` : 'échantillon insuffisant'} (${championName(Number(selected.id.split('-')[0]))} avec ${championName(Number(selected.id.split('-')[1]))}).`
            : 'Choisissez un lien ou une ligne du tableau.'}
        </styled.p>
        {pairsTable}
      </Section>
    </>
  )
}
