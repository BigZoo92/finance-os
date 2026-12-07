/**
 * Simulated orders — proposing one from a recommendation, then the list of orders with their
 * state, audit trail, fills and reconciliation. The owner approves the exact order: the approval
 * sends the order's own canonical hash, shown next to the action. Execution runs the
 * deterministic simulator only.
 */
import type { RecommendationViewDto } from '@finance-os/api-contract/intelligence'
import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { Amount, Badge, Button, Input, Status } from '@finance-os/ui/components'
import { ChevronDownPixelIcon } from '@finance-os/ui/icons/pixel'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useId, useState } from 'react'
import {
  detailLabel,
  dividedList,
  mutedText,
  sectionTitle,
} from '@/components/investments/decision-styles'
import { describedBy, FormAlert } from '@/components/investments/settings-shared'
import { ACTION_LABEL, formatDecimal, formatDecisionDateTime } from '@/features/intelligence/labels'
import {
  type IntentProposalResult,
  type PreTradeCheck,
  postIntentApproval,
  postIntentExecution,
  postSimulationIntent,
  type SimulationIntent,
} from '@/features/simulation/api'
import { simulationQueryKeys } from '@/features/simulation/query-options'
import {
  INTENT_STATE_VIEW,
  preTradeCheckLabel,
  SIDE_LABEL,
  simulationErrorMessage,
} from '@/features/simulation/simulation'
import { InstrumentName } from './simulation-panels'

const card = css({
  rounded: 'surface',
  borderWidth: '1px',
  borderColor: 'border/70',
  bg: 'surface.1',
  px: '4',
  py: '4',
  md: { px: '5' },
})

const metaGrid = css({
  mt: '4',
  display: 'grid',
  gap: '3',
  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  md: { gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' },
})

const metaValue = css({ mt: '1', textStyle: 'xs', color: 'foreground', lineHeight: 'relaxed' })

const hash = css({
  display: 'block',
  mt: '1.5',
  textStyle: 'financial',
  fontSize: 'xs',
  color: 'foreground',
  overflowWrap: 'anywhere',
})

const disclosureSummary = css({
  display: 'inline-flex',
  minH: '11',
  cursor: 'pointer',
  listStyleType: 'none',
  alignItems: 'center',
  gap: '2',
  rounded: 'control',
  textStyle: 'sm',
  fontWeight: 'medium',
  color: 'muted.foreground',
  outlineStyle: 'none',
  _hover: { color: 'foreground' },
  _focusVisible: { boxShadow: '0 0 0 2px color-mix(in srgb, {colors.ring} 70%, transparent)' },
  '&::-webkit-details-marker': { display: 'none' },
  sm: { minH: '9' },
})

const visuallyHidden = css({ srOnly: true })

const actionButton = { size: 'sm', minH: '11', sm: { minH: '8' } } as const

// ---------------------------------------------------------------------------
// Proposal
// ---------------------------------------------------------------------------

function PreTradeChecks({ checks }: { checks: PreTradeCheck[] }) {
  return (
    <styled.ul mt="1.5" spaceY="1">
      {checks.map(check => (
        <li key={check.check}>
          <Status
            tone={check.passed ? 'positive' : 'negative'}
            label={`${preTradeCheckLabel(check.check)} : ${check.passed ? 'validé' : 'bloquant'}`}
          />
          {check.passed ? null : (
            <styled.span display="block" mt="0.5" textStyle="xs" color="muted.foreground">
              {check.detail}
            </styled.span>
          )}
        </li>
      ))}
    </styled.ul>
  )
}

function ProposalResult({ result }: { result: IntentProposalResult }) {
  const state = INTENT_STATE_VIEW[result.state]
  return (
    <styled.output display="block" mt="4" borderLeftWidth="2px" borderColor="primary" pl="3">
      <Status tone={state.tone} label={`Ordre simulé créé : ${state.label.toLowerCase()}`} />
      <styled.p mt="2" className={detailLabel}>
        Empreinte de l’ordre
      </styled.p>
      <code className={hash}>{result.canonicalHash}</code>
      {result.checks.length > 0 ? (
        <>
          <styled.p mt="3" className={detailLabel}>
            Contrôles avant ordre
          </styled.p>
          <PreTradeChecks checks={result.checks} />
        </>
      ) : null}
    </styled.output>
  )
}

/**
 * Admin only. The recommendations offered are a pre-filter of the current decision (an order
 * needs a buy or sell with instrument, account, amount and reference price); the API checks
 * again and says why one cannot become a simulated order.
 */
export function ProposeIntentPanel({
  recommendations,
  instrumentNames,
}: {
  recommendations: RecommendationViewDto[]
  instrumentNames: Map<string, string>
}) {
  const id = useId()
  const queryClient = useQueryClient()
  const [manualId, setManualId] = useState('')
  const [validationError, setValidationError] = useState<string | null>(null)
  const mutation = useMutation({
    mutationFn: postSimulationIntent,
    onSuccess: async () => {
      setManualId('')
      await queryClient.invalidateQueries({ queryKey: simulationQueryKeys.all })
    },
  })

  const propose = (recommendationId: string) => {
    setValidationError(null)
    mutation.mutate(recommendationId)
  }

  return (
    <section aria-labelledby="simulation-propose-title">
      <h2 id="simulation-propose-title" className={sectionTitle}>
        Simuler une recommandation
      </h2>
      {recommendations.length === 0 ? (
        <styled.p mt="3" className={mutedText}>
          Aucune recommandation ouverte ne correspond à un ordre simulable.
        </styled.p>
      ) : (
        <styled.ul mt="2" className={dividedList}>
          {recommendations.map(recommendation => (
            <styled.li
              key={recommendation.id}
              display="grid"
              gap="2"
              py="3"
              sm={{
                gridTemplateColumns: 'minmax(0, 1fr) auto auto',
                alignItems: 'center',
                gap: '4',
              }}
            >
              <styled.div minW="0">
                <styled.div display="flex" flexWrap="wrap" alignItems="center" gap="2">
                  <Badge variant="outline">{ACTION_LABEL[recommendation.action]}</Badge>
                  {recommendation.instrument ? (
                    <InstrumentName id={recommendation.instrument.id} names={instrumentNames} />
                  ) : null}
                </styled.div>
                <styled.p mt="1" textStyle="xs" color="muted.foreground" lineClamp="2">
                  {recommendation.summary}
                </styled.p>
              </styled.div>
              <Amount
                value={recommendation.amountEur}
                decimals={0}
                unavailableLabel="Montant inconnu"
              />
              <Button
                type="button"
                variant="outline"
                {...actionButton}
                disabled={mutation.isPending}
                aria-label={`Simuler : ${recommendation.summary}`}
                onClick={() => propose(recommendation.id)}
              >
                Simuler
              </Button>
            </styled.li>
          ))}
        </styled.ul>
      )}

      <styled.form
        mt="4"
        display="flex"
        flexWrap="wrap"
        alignItems="flex-end"
        gap="2"
        aria-label="Simuler par identifiant"
        noValidate
        onSubmit={event => {
          event.preventDefault()
          const trimmed = manualId.trim()
          if (trimmed.length === 0 || trimmed.length > 256) {
            setValidationError('Indiquez l’identifiant d’une recommandation.')
            return
          }
          propose(trimmed)
        }}
      >
        <styled.div display="flex" flexDirection="column" gap="1.5" flex="1" minW="14rem">
          <styled.label htmlFor={`${id}-recommendation`} textStyle="xs" color="muted.foreground">
            Identifiant de recommandation
          </styled.label>
          <Input
            id={`${id}-recommendation`}
            value={manualId}
            maxLength={256}
            autoComplete="off"
            spellCheck={false}
            onChange={event => setManualId(event.target.value)}
            {...describedBy(
              `${id}-recommendation`,
              validationError ? { error: validationError } : {}
            )}
          />
        </styled.div>
        <Button type="submit" variant="outline" {...actionButton} disabled={mutation.isPending}>
          {mutation.isPending ? 'Création' : 'Proposer'}
        </Button>
      </styled.form>
      {validationError ? (
        <styled.p id={`${id}-recommendation-error`} mt="2" textStyle="xs" color="negative">
          {validationError}
        </styled.p>
      ) : null}
      {mutation.isError ? (
        <styled.div mt="3">
          <FormAlert>{simulationErrorMessage(mutation.error)}</FormAlert>
        </styled.div>
      ) : null}
      {mutation.data ? <ProposalResult result={mutation.data} /> : null}
    </section>
  )
}

// ---------------------------------------------------------------------------
// Orders
// ---------------------------------------------------------------------------

function AuditTrail({ events }: { events: SimulationIntent['events'] }) {
  if (events.length === 0) return null
  return (
    <styled.details mt="3">
      <summary className={disclosureSummary}>
        Journal ({events.length})
        <ChevronDownPixelIcon size={13} aria-hidden="true" />
      </summary>
      <styled.ol mt="1" spaceY="1.5" textStyle="xs">
        {events.map(event => (
          <styled.li
            key={`${event.at}-${event.to}`}
            display="flex"
            flexWrap="wrap"
            columnGap="3"
            rowGap="0.5"
          >
            <styled.time dateTime={event.at} textStyle="financial" color="muted.foreground">
              {formatDecisionDateTime(event.at)}
            </styled.time>
            <styled.span color="foreground">
              {event.from ? (
                <>
                  {INTENT_STATE_VIEW[event.from].label}
                  <span aria-hidden="true"> → </span>
                  <span className={visuallyHidden}> puis </span>
                </>
              ) : null}
              {INTENT_STATE_VIEW[event.to].label}
            </styled.span>
            {event.reason ? (
              <styled.span color="muted.foreground">{event.reason}</styled.span>
            ) : null}
          </styled.li>
        ))}
      </styled.ol>
    </styled.details>
  )
}

function Fills({ intent }: { intent: SimulationIntent }) {
  const filled = intent.state === 'FILLED' || intent.state === 'PARTIALLY_FILLED'
  if (!filled && intent.filledQuantity === 0) return null
  return (
    <styled.div mt="3" display="flex" flexWrap="wrap" alignItems="center" columnGap="4" rowGap="1">
      <styled.span textStyle="xs" color="muted.foreground">
        Exécuté :{' '}
        <styled.span textStyle="financial" color="foreground">
          {formatDecimal(intent.filledQuantity, 6)}
        </styled.span>{' '}
        sur{' '}
        <styled.span textStyle="financial" color="foreground">
          {formatDecimal(intent.quantity, 6)}
        </styled.span>
      </styled.span>
      {intent.fill ? (
        <>
          <styled.span textStyle="xs" color="muted.foreground">
            Prix simulé <Amount value={intent.fill.price} decimals={4} />
          </styled.span>
          <styled.span textStyle="xs" color="muted.foreground">
            Frais <Amount value={intent.fill.feesEur} decimals={2} />
          </styled.span>
          <styled.time dateTime={intent.fill.filledAt} textStyle="xs" color="muted.foreground">
            {formatDecisionDateTime(intent.fill.filledAt)}
          </styled.time>
        </>
      ) : null}
      {intent.reconciled ? (
        <Status tone="positive" label="Rapproché" />
      ) : (
        <Status tone="negative" label="Écart de rapprochement" />
      )}
    </styled.div>
  )
}

function ApproveAction({
  intent,
  approvalTtlMinutes,
}: {
  intent: SimulationIntent
  approvalTtlMinutes: number
}) {
  const queryClient = useQueryClient()
  const mutation = useMutation({
    mutationFn: postIntentApproval,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: simulationQueryKeys.all }),
  })
  return (
    <styled.div mt="4" borderTopWidth="1px" borderColor="border/70" pt="4" spaceY="3">
      <div>
        <p className={detailLabel}>Empreinte approuvée</p>
        <code className={hash}>{intent.canonicalHash}</code>
        <styled.p mt="1.5" textStyle="xs" color="muted.foreground">
          L’approbation porte sur cet ordre exact et expire après {approvalTtlMinutes} min.
        </styled.p>
      </div>
      <Button
        type="button"
        {...actionButton}
        disabled={mutation.isPending}
        onClick={() =>
          mutation.mutate({ intentId: intent.id, challengeHash: intent.canonicalHash })
        }
      >
        {mutation.isPending ? 'Approbation' : 'Approuver l’ordre simulé'}
      </Button>
      {mutation.isError ? <FormAlert>{simulationErrorMessage(mutation.error)}</FormAlert> : null}
      {mutation.data ? (
        <styled.output display="block">
          <Status
            tone="positive"
            label={`Approuvé jusqu’au ${formatDecisionDateTime(mutation.data.expiresAt)}`}
          />
        </styled.output>
      ) : null}
    </styled.div>
  )
}

function ExecuteAction({ intent }: { intent: SimulationIntent }) {
  const queryClient = useQueryClient()
  const mutation = useMutation({
    mutationFn: postIntentExecution,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: simulationQueryKeys.all }),
  })
  const result = mutation.data ? INTENT_STATE_VIEW[mutation.data.state] : null
  return (
    <styled.div mt="4" borderTopWidth="1px" borderColor="border/70" pt="4" spaceY="3">
      <Button
        type="button"
        {...actionButton}
        disabled={mutation.isPending}
        onClick={() => mutation.mutate(intent.id)}
      >
        {mutation.isPending ? 'Simulation en cours' : 'Exécuter en simulation'}
      </Button>
      {mutation.isError ? <FormAlert>{simulationErrorMessage(mutation.error)}</FormAlert> : null}
      {result ? (
        <styled.output display="block">
          <Status tone={result.tone} label={result.label} />
        </styled.output>
      ) : null}
    </styled.div>
  )
}

function IntentCard({
  intent,
  canAct,
  approvalTtlMinutes,
  instrumentNames,
  accountNames,
}: {
  intent: SimulationIntent
  canAct: boolean
  approvalTtlMinutes: number
  instrumentNames: Map<string, string>
  accountNames: Map<string, string>
}) {
  const titleId = useId()
  const state = INTENT_STATE_VIEW[intent.state]
  const blocking = intent.checks.filter(check => !check.passed).length
  return (
    <article className={card} aria-labelledby={titleId}>
      <styled.div
        display="flex"
        flexDirection="column"
        gap="2"
        sm={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' }}
      >
        <styled.div minW="0" display="flex" flexWrap="wrap" alignItems="center" gap="2">
          <Badge variant="outline">{SIDE_LABEL[intent.side]}</Badge>
          <styled.span id={titleId} minW="0">
            <InstrumentName id={intent.instrumentId} names={instrumentNames} />
          </styled.span>
        </styled.div>
        <styled.div
          display="flex"
          flexShrink="0"
          alignItems="baseline"
          justifyContent="space-between"
          gap="3"
          sm={{ flexDirection: 'column', alignItems: 'flex-end' }}
        >
          <Amount value={intent.notionalEur} decimals={2} textStyle="lg" fontWeight="medium" />
          <Status tone={state.tone} label={state.label} />
        </styled.div>
      </styled.div>

      <dl className={metaGrid}>
        <div>
          <dt className={detailLabel}>Quantité</dt>
          <dd className={metaValue}>
            <styled.span textStyle="financial">{formatDecimal(intent.quantity, 6)}</styled.span>
          </dd>
        </div>
        <div>
          <dt className={detailLabel}>Prix limite</dt>
          <dd className={metaValue}>
            <Amount value={intent.limitPrice} decimals={4} />
          </dd>
        </div>
        <div>
          <dt className={detailLabel}>Compte</dt>
          <dd className={metaValue}>{accountNames.get(intent.accountId) ?? intent.accountId}</dd>
        </div>
        <div>
          <dt className={detailLabel}>Créé le</dt>
          <dd className={metaValue}>{formatDecisionDateTime(intent.createdAt)}</dd>
        </div>
      </dl>

      <Fills intent={intent} />
      {intent.state === 'APPROVED' && intent.approvalExpiresAt ? (
        <styled.p mt="3" textStyle="xs" color="muted.foreground">
          Approuvé jusqu’au {formatDecisionDateTime(intent.approvalExpiresAt)}
        </styled.p>
      ) : null}
      {intent.checks.length > 0 ? (
        <styled.details mt="3">
          <summary className={disclosureSummary}>
            {blocking === 0
              ? 'Contrôles avant ordre validés'
              : `Contrôles avant ordre : ${blocking} bloquant${blocking > 1 ? 's' : ''}`}
            <ChevronDownPixelIcon size={13} aria-hidden="true" />
          </summary>
          <PreTradeChecks checks={intent.checks} />
        </styled.details>
      ) : null}
      <AuditTrail events={intent.events} />

      {canAct && intent.state === 'AWAITING_APPROVAL' ? (
        <ApproveAction intent={intent} approvalTtlMinutes={approvalTtlMinutes} />
      ) : null}
      {canAct && intent.state === 'APPROVED' ? <ExecuteAction intent={intent} /> : null}
    </article>
  )
}

export function IntentList({
  intents,
  canAct,
  approvalTtlMinutes,
  instrumentNames,
  accountNames,
}: {
  intents: SimulationIntent[]
  canAct: boolean
  approvalTtlMinutes: number
  instrumentNames: Map<string, string>
  accountNames: Map<string, string>
}) {
  return (
    <section aria-labelledby="simulation-intents-title">
      <h2 id="simulation-intents-title" className={sectionTitle}>
        Ordres simulés
      </h2>
      {intents.length === 0 ? (
        <styled.p mt="3" className={mutedText}>
          Aucun ordre simulé.
        </styled.p>
      ) : (
        <styled.div mt="3" spaceY="3">
          {intents.map(intent => (
            <IntentCard
              key={intent.id}
              intent={intent}
              canAct={canAct}
              approvalTtlMinutes={approvalTtlMinutes}
              instrumentNames={instrumentNames}
              accountNames={accountNames}
            />
          ))}
        </styled.div>
      )}
    </section>
  )
}
