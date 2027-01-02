import { css, cva } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import {
  Amount,
  CurrencyAmount,
  Freshness,
  Progress,
  ProviderStatus,
  type ProviderStatusKind,
  Status,
  ValuationState,
} from '@finance-os/ui/components'
import { BankPixelIcon } from '@finance-os/ui/icons/pixel'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { ManualAssetsEditor } from '@/components/patrimoine/manual-assets-editor'
import { PersonalEmptyState } from '@/components/personal/personal-ux'
import { PageHeader } from '@/components/surfaces/page-header'
import { UnavailableState } from '@/components/surfaces/unavailable-state'
import { authMeQueryOptions } from '@/features/auth-query-options'
import type { AuthMode } from '@/features/auth-types'
import { resolveAuthViewState } from '@/features/auth-view-state'
import { dashboardSummaryQueryOptionsWithMode } from '@/features/dashboard-query-options'
import type { DashboardRange, DashboardSummaryResponse } from '@/features/dashboard-types'
import {
  getPositionIsin,
  groupBridgedPositionsByAssetId,
} from '@/features/investments/powens-investment-assets'
import { buildPatrimoineViewModel } from '@/features/patrimoine-view-model'
import { prefetchPanelQuery } from '@/features/route-prefetch'

const searchSchema = z.object({ range: z.enum(['7d', '30d', '90d']).optional() })
const resolveRange = (value: string | undefined): DashboardRange =>
  value === '7d' || value === '90d' ? value : '30d'

const connectionStatus = (
  status: DashboardSummaryResponse['connections'][number]['status']
): ProviderStatusKind => {
  if (status === 'connected') return 'connected'
  if (status === 'syncing') return 'syncing'
  if (status === 'reconnect_required') return 'reconnect_required'
  return 'error'
}

const assetTypeLabel = (type: DashboardSummaryResponse['assets'][number]['type']) => {
  if (type === 'cash') return 'Liquidités'
  if (type === 'investment') return 'Investissement'
  return 'Manuel'
}

export const Route = createFileRoute('/_app/patrimoine')({
  staticData: { domain: 'finance' },
  validateSearch: search => searchSchema.parse(search),
  loaderDeps: ({ search }) => ({ range: resolveRange(search.range) }),
  loader: async ({ context, deps }) => {
    const auth = await context.queryClient.fetchQuery(authMeQueryOptions())
    const mode: AuthMode | undefined =
      auth.mode === 'admin' ? 'admin' : auth.mode === 'demo' ? 'demo' : undefined
    if (!mode) return
    // Fail-soft: an unavailable summary renders honest unavailable sections and keeps the
    // admin manual assets editor (its own query) usable.
    await prefetchPanelQuery(
      context.queryClient,
      dashboardSummaryQueryOptionsWithMode({ range: deps.range, mode })
    )
  },
  component: PatrimoinePage,
})

// `divide-y divide-border border-y border-border`: framed list with a rule between rows.
const dividedList = css({
  borderYWidth: '1px',
  borderColor: 'border',
  '& > :not(:last-child)': { borderBottomWidth: '1px', borderColor: 'border' },
})

// Same section rhythm as Cockpit and Dépenses: mono eyebrow, not a heading-sized title.
const sectionTitle = css({ textStyle: 'eyebrow', color: 'muted.foreground' })

// Same categorical colors and order as the cockpit "Répartition du patrimoine" bar.
const bucketTone = cva({
  base: {},
  variants: {
    tone: {
      cash: { bg: 'primary' },
      investment: { bg: 'warmAccent' },
      manual: { bg: 'teal' },
    },
    shape: { bar: {}, dot: { boxSize: '2', rounded: 'tile', flexShrink: '0' } },
  },
})

const sectionLead = css({ mt: '1', textStyle: 'sm', color: 'muted.foreground' })

const itemMeta = css({ mt: '1', textStyle: 'xs', color: 'muted.foreground' })

function PatrimoinePage() {
  const { range: searchRange } = Route.useSearch()
  const range = resolveRange(searchRange)
  const authQuery = useQuery(authMeQueryOptions())
  const authViewState = resolveAuthViewState({
    isPending: authQuery.isPending,
    ...(authQuery.data?.mode ? { mode: authQuery.data.mode } : {}),
  })
  const isAdmin = authViewState === 'admin'
  const authMode: AuthMode | undefined = isAdmin
    ? 'admin'
    : authViewState === 'demo'
      ? 'demo'
      : undefined
  const summaryQuery = useQuery(
    dashboardSummaryQueryOptionsWithMode({ range, ...(authMode ? { mode: authMode } : {}) })
  )
  const summary = summaryQuery.data
  const model = buildPatrimoineViewModel(summary)
  // Investment lines (Powens PEA, life insurance) under the account they make up.
  const linesByAssetId = groupBridgedPositionsByAssetId(summary?.positions ?? [])
  const summaryUnavailable = summaryQuery.isError && summary === undefined
  // Without a summary the lists have nothing to show: no zero counts, no "Aucune connexion".
  const sectionFallback = (
    <styled.p mt="3" textStyle="sm" color="muted.foreground">
      {summaryUnavailable ? 'Données indisponibles' : 'Chargement'}
    </styled.p>
  )

  return (
    <styled.div spaceY="8">
      <PageHeader
        eyebrow="Vue consolidée"
        icon={<BankPixelIcon size={12} />}
        title="Patrimoine"
        status={
          summaryQuery.isPending ? (
            <Status tone="progress" label="Chargement" />
          ) : summaryUnavailable ? (
            <Status tone="negative" label="Données indisponibles" />
          ) : summaryQuery.isError ? (
            <Status tone="attention" label="Données anciennes" />
          ) : model.totalValue === null ? (
            <Status tone="attention" label="Valorisation incomplète" />
          ) : (
            <Status tone="positive" label="Patrimoine consolidé" />
          )
        }
      />

      <styled.section borderYWidth="1px" borderColor="border" py="6">
        <styled.div
          display="grid"
          gap="6"
          md={{
            gridTemplateColumns: 'minmax(0, 1.3fr) minmax(16rem, 0.7fr)',
            alignItems: 'flex-end',
          }}
        >
          <div>
            <styled.p
              fontFamily="mono"
              fontSize="11px"
              textTransform="uppercase"
              letterSpacing="0.16em"
              color="muted.foreground"
            >
              Valeur nette connue
            </styled.p>
            <Amount
              value={model.totalValue}
              decimals={0}
              mt="2"
              display="block"
              textStyle="4xl"
              fontWeight="semibold"
              sm={{ textStyle: '5xl' }}
            />
            {summaryUnavailable ? (
              <UnavailableState
                label="Valeur nette indisponible"
                onRetry={() => void summaryQuery.refetch()}
                className={css({ mt: '3' })}
              />
            ) : (
              <styled.div mt="3" display="flex" flexWrap="wrap" columnGap="5" rowGap="2">
                <Freshness asOf={model.asOf} />
                {model.unknownValueCount > 0 ? (
                  <Status
                    tone="attention"
                    label={`${model.unknownValueCount} valeur${model.unknownValueCount > 1 ? 's' : ''} inconnue${model.unknownValueCount > 1 ? 's' : ''}`}
                  />
                ) : null}
              </styled.div>
            )}
          </div>
          <styled.div
            borderLeftWidth="1px"
            borderColor="border"
            pl="5"
            mdDown={{ borderLeftWidth: '0', borderTopWidth: '1px', pl: '0', pt: '5' }}
          >
            <styled.div
              display="flex"
              alignItems="center"
              justifyContent="space-between"
              gap="4"
              textStyle="sm"
            >
              <styled.span color="muted.foreground">Couverture de valorisation</styled.span>
              <span className={css({ textStyle: 'financial' })}>
                {model.coveragePercent === null
                  ? 'Indisponible'
                  : `${model.coveragePercent.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`}
              </span>
            </styled.div>
            <Progress value={model.coveragePercent} label="Couverture de valorisation" mt="3" />
          </styled.div>
        </styled.div>
      </styled.section>

      <styled.section
        display="grid"
        gap="6"
        lg={{ gridTemplateColumns: 'minmax(0, 1fr) minmax(18rem, 0.48fr)' }}
      >
        <div>
          <h2 className={sectionTitle}>Composition connue</h2>
          {summary ? (
            <>
              {/* Part of the whole at a glance, the visual twin of the cockpit breakdown bar. */}
              <styled.div
                mt="4"
                display="flex"
                h="1.5"
                gap="0.5"
                overflow="hidden"
                rounded="3px"
                bg="foreground/9"
                aria-hidden="true"
              >
                {model.buckets
                  .filter(bucket => bucket.value !== null && bucket.value > 0)
                  .map(bucket => (
                    <span
                      key={bucket.key}
                      className={bucketTone({ tone: bucket.key, shape: 'bar' })}
                      style={{ flexGrow: bucket.value ?? 0 }}
                    />
                  ))}
              </styled.div>
              <styled.div mt="3" className={dividedList}>
                {model.buckets.map(bucket => (
                  <styled.div
                    key={bucket.key}
                    display="grid"
                    gap="2"
                    py="4"
                    sm={{ gridTemplateColumns: 'minmax(0, 1fr) auto', alignItems: 'center' }}
                  >
                    <div>
                      <styled.p fontWeight="medium" display="flex" alignItems="center" gap="2">
                        <span
                          className={bucketTone({ tone: bucket.key, shape: 'dot' })}
                          aria-hidden="true"
                        />
                        {bucket.label}
                      </styled.p>
                      <p className={itemMeta}>
                        {bucket.itemCount} actif{bucket.itemCount !== 1 ? 's' : ''}
                        {bucket.unknownValueCount > 0
                          ? `, ${bucket.unknownValueCount} sans conversion fiable`
                          : ''}
                      </p>
                    </div>
                    <Amount
                      value={bucket.value}
                      decimals={0}
                      textStyle="lg"
                      fontWeight="semibold"
                      sm={{ textAlign: 'right' }}
                    />
                  </styled.div>
                ))}
              </styled.div>
            </>
          ) : (
            sectionFallback
          )}
        </div>
        <styled.div
          borderLeftWidth="1px"
          borderColor="border"
          pl="6"
          lgDown={{ borderLeftWidth: '0', borderTopWidth: '1px', pl: '0', pt: '6' }}
        >
          <h2 className={sectionTitle}>Évolution</h2>
          <styled.p
            mt="4"
            fontFamily="mono"
            textStyle="xs"
            textTransform="uppercase"
            letterSpacing="0.12em"
            color="muted.foreground"
          >
            Données insuffisantes
          </styled.p>
          <styled.p mt="2" textStyle="sm" lineHeight="relaxed" color="muted.foreground">
            L’historique actuel ne permet pas de calculer une performance patrimoniale fiable.
          </styled.p>
        </styled.div>
      </styled.section>

      <styled.section spaceY="4">
        <div>
          <h2 className={sectionTitle}>Connexions</h2>
          <p className={sectionLead}>État des sources qui alimentent le patrimoine.</p>
        </div>
        {!summary ? (
          sectionFallback
        ) : summary.connections.length ? (
          <div className={dividedList}>
            {summary.connections.map(connection => (
              <styled.div
                key={connection.powensConnectionId}
                display="flex"
                flexDirection="column"
                gap="2"
                py="4"
                sm={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
              >
                <div>
                  <styled.p fontWeight="medium">
                    {connection.providerInstitutionName ?? 'Établissement non identifié'}
                  </styled.p>
                  <p className={itemMeta}>
                    {connection.accountCount} compte{connection.accountCount !== 1 ? 's' : ''}
                  </p>
                </div>
                <styled.div display="flex" flexWrap="wrap" alignItems="center" gap="4">
                  <Freshness asOf={connection.lastSuccessAt ?? connection.lastSyncAt} />
                  <ProviderStatus status={connectionStatus(connection.status)} />
                </styled.div>
              </styled.div>
            ))}
          </div>
        ) : (
          <PersonalEmptyState
            title="Aucune connexion"
            description="Aucune source bancaire n’alimente actuellement le patrimoine."
          />
        )}
      </styled.section>

      <styled.section spaceY="4">
        <div>
          <h2 className={sectionTitle}>Actifs</h2>
          <p className={sectionLead}>Valeurs natives et état de leur valorisation.</p>
        </div>
        {!summary ? (
          sectionFallback
        ) : summary.assets.length ? (
          <div className={dividedList}>
            {summary.assets.map(asset => (
              <styled.article
                key={asset.assetId}
                display="grid"
                gap="3"
                py="4"
                sm={{ gridTemplateColumns: 'minmax(0, 1fr) auto', alignItems: 'center' }}
              >
                <styled.div minW="0">
                  <styled.div display="flex" flexWrap="wrap" alignItems="center" gap="3">
                    <styled.p fontWeight="medium">{asset.name}</styled.p>
                    <ValuationState
                      state={
                        asset.valuationStatus ??
                        (asset.origin === 'manual' ? 'manual' : 'unavailable')
                      }
                    />
                  </styled.div>
                  <p className={itemMeta}>
                    {assetTypeLabel(asset.type)}
                    {asset.providerInstitutionName ? `, ${asset.providerInstitutionName}` : ''}
                  </p>
                </styled.div>
                <styled.div sm={{ textAlign: 'right' }}>
                  <CurrencyAmount
                    value={asset.valuation}
                    currency={asset.currency}
                    fontWeight="semibold"
                  />
                  <Freshness
                    asOf={asset.valuationAsOf}
                    mt="1"
                    display="flex"
                    sm={{ justifyContent: 'flex-end' }}
                  />
                </styled.div>
                {linesByAssetId.get(asset.assetId)?.length ? (
                  <styled.ul
                    aria-label={`Lignes de ${asset.name}`}
                    sm={{ gridColumn: '1 / -1' }}
                    borderLeftWidth="1px"
                    borderColor="border"
                    pl="4"
                    spaceY="2"
                  >
                    {linesByAssetId.get(asset.assetId)?.map(line => {
                      const isin = getPositionIsin(line)
                      return (
                        <styled.li
                          key={line.positionId}
                          display="flex"
                          alignItems="baseline"
                          justifyContent="space-between"
                          gap="4"
                          textStyle="sm"
                        >
                          <styled.span minW="0">
                            {line.name}
                            {isin ? (
                              <styled.span
                                ml="2"
                                fontFamily="mono"
                                textStyle="xs"
                                color="muted.foreground"
                              >
                                {isin}
                              </styled.span>
                            ) : null}
                          </styled.span>
                          <CurrencyAmount
                            value={line.currentValue ?? line.lastKnownValue}
                            currency={line.currency}
                          />
                        </styled.li>
                      )
                    })}
                  </styled.ul>
                ) : null}
              </styled.article>
            ))}
          </div>
        ) : (
          <PersonalEmptyState
            title="Aucun actif"
            description="Les actifs apparaîtront ici lorsqu’une source ou une saisie manuelle en fournit."
          />
        )}
      </styled.section>

      {isAdmin ? <ManualAssetsEditor range={range} /> : null}
    </styled.div>
  )
}
