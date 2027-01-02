import { css, cva } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { Button, Status } from '@finance-os/ui/components'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ProvenanceBadge } from '@/domains/shared/provenance'
import type { AuthMode } from '@/features/auth-types'
import {
  reliabilityQueryKeys,
  reliabilityQueryOptionsWithMode,
  requestProviderRetry,
  setKillSwitch,
} from '@/features/reliability/query-options'
import {
  categoryLabel,
  createReliabilityViewModel,
  repairStatusLabel,
} from '@/features/reliability/view-model'
import { pushToast } from '@/lib/toast-store'

const sectionTitle = css({ textStyle: 'sm', fontWeight: 'semibold' })
const framedList = css({ mt: '2', borderYWidth: '1px', borderColor: 'border/60' })
const row = cva({
  base: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '4',
    flexWrap: 'wrap',
    borderBottomWidth: '1px',
    borderColor: 'border/50',
    py: '3',
    _last: { borderBottomWidth: '0' },
  },
})
const itemTitle = css({ textStyle: 'sm', fontWeight: 'medium' })
const itemMeta = css({ mt: '1', textStyle: 'xs', color: 'muted.foreground' })
const mono = css({ fontFamily: 'mono', textStyle: 'xs', color: 'muted.foreground' })
const empty = css({ py: '3', textStyle: 'xs', color: 'muted.foreground' })

/**
 * Integration reliability (admin ops): provider states, freshness, incidents,
 * repair attempts, Discord notices and kill switches. Visitors see the
 * labelled demo fixture and no action.
 */
export function ReliabilityPanel({
  mode,
  compact = false,
}: {
  mode: AuthMode | undefined
  compact?: boolean
}) {
  const queryClient = useQueryClient()
  const query = useQuery(reliabilityQueryOptionsWithMode({ mode }))
  const model = createReliabilityViewModel(query.data)
  const isAdmin = mode === 'admin' && model !== null && !model.isDemo
  const refresh = () => queryClient.invalidateQueries({ queryKey: reliabilityQueryKeys.all })
  const fail = (title: string) => () =>
    pushToast({ title, description: 'Réessayez dans un instant.', tone: 'error' })

  const retry = useMutation({
    mutationFn: requestProviderRetry,
    onSuccess: () => {
      pushToast({
        tone: 'success',
        title: 'Relance demandée',
        description: 'Le prochain passage du worker la traite.',
      })
      void refresh()
    },
    onError: fail('Relance impossible'),
  })
  const killSwitch = useMutation({
    mutationFn: setKillSwitch,
    onSuccess: () => void refresh(),
    onError: fail('Arrêt d’urgence non modifié'),
  })

  if (query.isPending && mode !== undefined) {
    return <p className={empty}>Chargement de la fiabilité des intégrations.</p>
  }
  if (query.isError || model === null) {
    return <p className={empty}>Fiabilité des intégrations indisponible pour le moment.</p>
  }

  return (
    <styled.section aria-labelledby="reliability-title" spaceY="5">
      <styled.div
        display="flex"
        alignItems="center"
        justifyContent="space-between"
        gap="3"
        flexWrap="wrap"
      >
        <div>
          <h2 id="reliability-title" className={sectionTitle}>
            Fiabilité des intégrations
          </h2>
          <p className={itemMeta}>{model.summary}</p>
        </div>
        <styled.div display="flex" alignItems="center" gap="3" flexWrap="wrap">
          {model.isDemo ? <ProvenanceBadge provenance="demo" /> : null}
          <Status
            tone={model.killSwitchActive ? 'negative' : 'neutral'}
            label={model.killSwitchActive ? 'Arrêt d’urgence actif' : 'Arrêt d’urgence inactif'}
          />
          {isAdmin ? (
            <Button
              size="sm"
              variant="outline"
              disabled={killSwitch.isPending}
              onClick={() =>
                killSwitch.mutate({
                  scope: 'global',
                  stopped: !model.killSwitchActive,
                  reason: 'page Santé',
                })
              }
            >
              {model.killSwitchActive ? 'Lever l’arrêt' : 'Tout arrêter'}
            </Button>
          ) : null}
        </styled.div>
      </styled.div>

      <p className={itemMeta}>
        {model.discordLabel}. {model.repairLabel}. {model.autoMergeLabel}.
      </p>

      <div>
        <h3 className={sectionTitle}>États</h3>
        <div className={framedList}>
          {model.providers.map(provider => (
            <div key={provider.provider} className={row()}>
              <styled.div minW="0">
                <p className={itemTitle}>{provider.label}</p>
                <p className={itemMeta}>
                  {provider.age ? `Dernier succès ${provider.age}` : 'Aucun succès enregistré'}
                  {provider.error ? `. ${provider.error}` : ''}
                  {provider.stopped ? '. Réparations arrêtées' : ''}
                </p>
              </styled.div>
              <styled.div display="flex" alignItems="center" gap="3">
                <Status tone={provider.view.tone} label={provider.view.label} />
                {isAdmin &&
                !compact &&
                provider.state !== 'healthy' &&
                provider.state !== 'unknown' ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={retry.isPending}
                    onClick={() => retry.mutate(provider.provider)}
                  >
                    Relancer
                  </Button>
                ) : null}
              </styled.div>
            </div>
          ))}
        </div>
      </div>

      {compact ? null : (
        <styled.div
          display="grid"
          gap="7"
          lg={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}
        >
          <div>
            <h3 className={sectionTitle}>Incidents actifs</h3>
            <div className={framedList}>
              {model.activeIncidents.length === 0 ? (
                <p className={empty}>Aucun incident actif.</p>
              ) : null}
              {model.activeIncidents.map(incident => (
                <div key={incident.id} className={row()}>
                  <styled.div minW="0">
                    <p className={itemTitle}>
                      {incident.provider} {categoryLabel(incident.category)}
                    </p>
                    <p className={itemMeta}>
                      {incident.severity}, {incident.occurrences} occurrence
                      {incident.occurrences > 1 ? 's' : ''}
                      {incident.repairable ? ', réparable' : ''}
                    </p>
                  </styled.div>
                  <span className={mono}>{incident.fingerprint}</span>
                </div>
              ))}
            </div>
          </div>
          <div>
            <h3 className={sectionTitle}>Réparations</h3>
            <div className={framedList}>
              {model.repairs.length === 0 ? <p className={empty}>Aucune tentative.</p> : null}
              {model.repairs.map(repair => (
                <div key={repair.id} className={row()}>
                  <styled.div minW="0">
                    <p className={itemTitle}>
                      {repair.provider} tentative {repair.attempt}
                    </p>
                    <p className={itemMeta}>
                      Mode {repair.mode}
                      {repair.risk ? `, risque ${repair.risk === 'low' ? 'faible' : 'élevé'}` : ''}
                    </p>
                  </styled.div>
                  <Status tone="neutral" label={repairStatusLabel(repair.status)} />
                </div>
              ))}
            </div>
          </div>
        </styled.div>
      )}

      {compact ? null : (
        <div>
          <h3 className={sectionTitle}>Notifications récentes</h3>
          <div className={framedList}>
            {model.notices.length === 0 ? <p className={empty}>Aucune notification.</p> : null}
            {model.notices.map(notice => (
              <div key={`${notice.kind}-${notice.createdAt}-${notice.provider}`} className={row()}>
                <p className={itemMeta}>{notice.text}</p>
                <Status
                  tone="neutral"
                  label={
                    notice.delivery === 'dry_run'
                      ? 'Simulation'
                      : notice.delivery === 'enqueued'
                        ? 'Envoyée au relais'
                        : 'Regroupée'
                  }
                />
              </div>
            ))}
          </div>
        </div>
      )}
    </styled.section>
  )
}
