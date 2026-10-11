/**
 * Simulation panels — the "simulation only" banner, the kill switch, the limits the simulator
 * enforces and the shadow portfolio its fills build. Nothing here can reach a broker: the API
 * refuses any order outside the `simulation` environment.
 */
import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { Amount, Badge, Button, Input, Status } from '@finance-os/ui/components'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { type ReactNode, useId, useState } from 'react'
import {
  dataTable,
  detailLabel,
  mutedText,
  sectionTitle,
} from '@/components/investments/decision-styles'
import { describedBy, FormAlert } from '@/components/investments/settings-shared'
import { formatDecimal, formatRatio } from '@/features/intelligence/labels'
import {
  type KillSwitchTarget,
  postKillSwitch,
  type SimulationState,
} from '@/features/simulation/api'
import { simulationQueryKeys } from '@/features/simulation/query-options'
import {
  buildKillSwitchBody,
  KILL_SWITCH_REASON,
  killSwitchView,
  simulationErrorMessage,
} from '@/features/simulation/simulation'

export const SIMULATION_ONLY_LABEL = 'Simulation : aucun ordre réel n’est jamais envoyé'

/** Shown first on every state of the page, demo and admin, loading and failed reads included. */
export function SimulationOnlyBanner() {
  return (
    <styled.div
      role="note"
      display="flex"
      flexWrap="wrap"
      alignItems="center"
      gap="3"
      rounded="surface"
      borderWidth="1px"
      borderColor="warning/40"
      bg="warning/8"
      px="4"
      py="3"
    >
      <Badge variant="warning">Simulation</Badge>
      <styled.p textStyle="sm" fontWeight="semibold" color="foreground">
        {SIMULATION_ONLY_LABEL}
      </styled.p>
    </styled.div>
  )
}

const metricGrid = css({
  display: 'grid',
  gap: '4',
  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
})

const metricValue = css({ mt: '1.5', textStyle: 'sm', color: 'foreground' })

export function KillSwitchPanel({
  state,
  reason,
  canEdit,
}: {
  state: SimulationState['killSwitch']
  reason: string | null
  canEdit: boolean
}) {
  const id = useId()
  const queryClient = useQueryClient()
  const view = killSwitchView(state)
  const [draft, setDraft] = useState('')
  const [validationError, setValidationError] = useState<string | null>(null)
  const mutation = useMutation({
    mutationFn: postKillSwitch,
    onSuccess: async () => {
      setDraft('')
      await queryClient.invalidateQueries({ queryKey: simulationQueryKeys.all })
    },
  })

  const submit = (target: KillSwitchTarget) => {
    mutation.reset()
    const result = buildKillSwitchBody(target, draft)
    if (!result.ok) {
      setValidationError(result.error)
      return
    }
    setValidationError(null)
    mutation.mutate(result.body)
  }

  return (
    <section aria-labelledby="simulation-kill-switch-title">
      <h2 id="simulation-kill-switch-title" className={sectionTitle}>
        Coupe-circuit
      </h2>
      <styled.div mt="3" spaceY="1.5">
        <Status tone={view.tone} label={view.label} textStyle="sm" fontWeight="medium" />
        <p className={mutedText}>{view.detail}</p>
        {reason ? (
          <styled.p textStyle="xs" color="muted.foreground">
            Raison : {reason}
          </styled.p>
        ) : null}
      </styled.div>

      {canEdit ? (
        <styled.form
          mt="4"
          spaceY="3"
          aria-label="Changer l’état du coupe-circuit"
          noValidate
          onSubmit={event => event.preventDefault()}
        >
          <styled.div display="flex" flexDirection="column" gap="1.5">
            <styled.label htmlFor={`${id}-reason`} textStyle="xs" color="muted.foreground">
              Raison (obligatoire)
            </styled.label>
            <Input
              id={`${id}-reason`}
              value={draft}
              maxLength={KILL_SWITCH_REASON.max}
              autoComplete="off"
              onChange={event => setDraft(event.target.value)}
              {...describedBy(`${id}-reason`, validationError ? { error: validationError } : {})}
            />
            {validationError ? (
              <styled.p id={`${id}-reason-error`} textStyle="xs" color="negative">
                {validationError}
              </styled.p>
            ) : null}
          </styled.div>
          <styled.div display="flex" flexWrap="wrap" gap="2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              minH="11"
              sm={{ minH: '8' }}
              disabled={mutation.isPending || state === 'ARMED'}
              onClick={() => submit('ARMED')}
            >
              Armer
            </Button>
            <Button
              type="button"
              size="sm"
              variant="destructive"
              minH="11"
              sm={{ minH: '8' }}
              disabled={mutation.isPending || state === 'TRIPPED'}
              onClick={() => submit('TRIPPED')}
            >
              Couper
            </Button>
          </styled.div>
          {mutation.isError ? (
            <FormAlert>{simulationErrorMessage(mutation.error)}</FormAlert>
          ) : null}
          {mutation.isSuccess ? (
            <styled.output display="block">
              <Status
                tone="positive"
                label={
                  mutation.data.state === 'ARMED' ? 'Coupe-circuit armé' : 'Coupe-circuit coupé'
                }
              />
            </styled.output>
          ) : null}
        </styled.form>
      ) : null}
    </section>
  )
}

function Metric({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className={detailLabel}>{label}</dt>
      <dd className={metricValue}>{children}</dd>
    </div>
  )
}

export function SimulationLimits({ limits }: { limits: SimulationState['limits'] }) {
  return (
    <section aria-labelledby="simulation-limits-title">
      <h2 id="simulation-limits-title" className={sectionTitle}>
        Limites
      </h2>
      <styled.dl mt="3" className={metricGrid}>
        <Metric label="Par ordre">
          <Amount value={limits.maxOrderEur} decimals={0} />
        </Metric>
        <Metric label="Par jour">
          <Amount value={limits.maxDailyEur} decimals={0} />
        </Metric>
        <Metric label="Écart au prix de référence">
          <styled.span textStyle="financial">{formatRatio(limits.maxCollarPct)}</styled.span>
        </Metric>
        <Metric label="Âge du prix de référence">
          <styled.span textStyle="financial">{limits.maxPriceAgeHours}</styled.span> h au plus
        </Metric>
        <Metric label="Validité d’une approbation">
          <styled.span textStyle="financial">{limits.approvalTtlMinutes}</styled.span> min
        </Metric>
        <Metric label="Refus avant coupure">
          <styled.span textStyle="financial">{limits.maxRejections}</styled.span>
        </Metric>
        <Metric label="Glissement simulé">
          <styled.span textStyle="financial">{limits.slippageBps}</styled.span> pb
        </Metric>
        <Metric label="Frais simulés">
          <styled.span textStyle="financial">{formatRatio(limits.feeRate)}</styled.span>
        </Metric>
      </styled.dl>
    </section>
  )
}

export function ShadowPortfolio({
  positions,
  instrumentNames,
}: {
  positions: SimulationState['shadowPositions']
  instrumentNames: Map<string, string>
}) {
  return (
    <section aria-labelledby="simulation-shadow-title">
      <h2 id="simulation-shadow-title" className={sectionTitle}>
        Portefeuille fictif
      </h2>
      {positions.length === 0 ? (
        <styled.p mt="3" className={mutedText}>
          Aucune position simulée.
        </styled.p>
      ) : (
        <styled.div mt="3" overflowX="auto">
          <table className={dataTable} aria-labelledby="simulation-shadow-title">
            <thead>
              <tr>
                <th scope="col">Instrument</th>
                <th scope="col">Quantité</th>
                <th scope="col">Coût net</th>
              </tr>
            </thead>
            <tbody>
              {positions.map(position => (
                <tr key={position.instrumentId}>
                  <th scope="row">
                    <InstrumentName id={position.instrumentId} names={instrumentNames} />
                  </th>
                  <td>
                    <styled.span textStyle="financial">
                      {formatDecimal(position.quantity, 6)}
                    </styled.span>
                  </td>
                  <td>
                    <Amount value={position.costEur} decimals={2} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </styled.div>
      )}
    </section>
  )
}

/** The instrument's name when the current decision knows it, else its identifier. */
export function InstrumentName({ id, names }: { id: string; names: Map<string, string> }) {
  const name = names.get(id)
  return name ? (
    <styled.span textStyle="sm" fontWeight="medium" color="foreground" minW="0">
      {name}
    </styled.span>
  ) : (
    <styled.span textStyle="financial" fontSize="sm" color="foreground" overflowWrap="anywhere">
      {id}
    </styled.span>
  )
}
