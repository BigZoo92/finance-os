/**
 * RecommendationCard — one recommendation of the decision episode, as the engine recorded it.
 *
 * The summary, amount, timing and status come first. The engine's reasons, tax, risks,
 * invalidation conditions and rejected alternatives stay one disclosure away. Admin owners
 * record what they did; the card never offers an execution path.
 */
import type {
  MetaDecisionViewDto,
  RecommendationViewDto,
} from '@finance-os/api-contract/intelligence'
import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { Amount, Badge, Button, Input, SegmentedControl, Status } from '@finance-os/ui/components'
import { ChevronDownPixelIcon } from '@finance-os/ui/icons/pixel'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { type ReactNode, useId, useState } from 'react'
import {
  ADVICE_KIND_VIEW,
  adviceAssumptions,
  adviceCaveats,
  adviceEvidence,
  adviceKindOf,
} from '@/features/intelligence/advice'
import { postRecommendationResponse } from '@/features/intelligence/api'
import {
  ACTION_LABEL,
  abstentionLabel,
  FLASH_CLASS_LABEL,
  FLASH_SEVERITY_VIEW,
  formatDecisionDate,
  formatRatio,
  isTradeAction,
  RECOMMENDATION_STATUS_VIEW,
  taxView,
  timingLabel,
} from '@/features/intelligence/labels'
import {
  buildOwnerResponseBody,
  emptyOwnerResponseDraft,
  isExecutionResponse,
  NOT_FOLLOWED_REASON_LABEL,
  NOTE_MAX_LENGTH,
  type NotFollowedReason,
  OWNER_RESPONSE_LABEL,
  type OwnerResponseDraft,
  type OwnerResponseKind,
} from '@/features/intelligence/owner-response'
import { intelligenceQueryKeys } from '@/features/intelligence/query-options'
import { toErrorMessage } from '@/lib/format'
import { bulletList, detailLabel } from './decision-styles'
import { GainRange } from './gain-range'

const card = css({
  rounded: 'surface',
  borderWidth: '1px',
  borderColor: 'border/70',
  bg: 'surface.1',
  px: '4',
  py: '4',
  md: { px: '5' },
})

const cardHead = css({
  display: 'flex',
  flexDirection: 'column',
  gap: '3',
  sm: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
})

const metaList = css({
  mt: '4',
  display: 'grid',
  gap: '3',
  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  md: { gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' },
})

const metaValue = css({ mt: '1', textStyle: 'xs', color: 'foreground', lineHeight: 'relaxed' })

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

const disclosureChevron = css({
  transitionProperty: 'transform, translate, scale, rotate',
  transitionDuration: 'fast',
  transitionTimingFunction: 'outQuart',
  '[data-group=recommendation-detail][open] &': { rotate: '180deg' },
  _motionReduce: { transitionProperty: 'none' },
})

const detailGrid = css({
  mt: '2',
  display: 'grid',
  gap: '5',
  borderTopWidth: '1px',
  borderColor: 'border/70',
  pt: '4',
  textStyle: 'sm',
  md: { gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' },
})

function DetailBlock({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <p className={detailLabel}>{label}</p>
      {children}
    </div>
  )
}

function TextList({ items }: { items: string[] }) {
  return (
    <ul className={bulletList}>
      {items.map(item => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  )
}

function TaxAndFees({ recommendation }: { recommendation: RecommendationViewDto }) {
  const tax = taxView(recommendation.expectedImpact.taxEur)
  return (
    <styled.div mt="1.5" spaceY="1.5">
      {tax.kind === 'unknown' ? (
        <Status tone="attention" label={tax.label} />
      ) : (
        <styled.p display="flex" flexWrap="wrap" alignItems="baseline" columnGap="2">
          <styled.span color="muted.foreground">{tax.label}</styled.span>
          {tax.kind === 'saving' ? (
            <Amount value={tax.amountEur} color="positive" />
          ) : (
            <Amount value={tax.amountEur} />
          )}
        </styled.p>
      )}
      <styled.p display="flex" flexWrap="wrap" alignItems="baseline" columnGap="2">
        <styled.span color="muted.foreground">Frais estimés</styled.span>
        <Amount value={recommendation.expectedImpact.feesEur} />
      </styled.p>
    </styled.div>
  )
}

function RecommendationDetail({
  recommendation,
  meta,
}: {
  recommendation: RecommendationViewDto
  meta: MetaDecisionViewDto | null
}) {
  const abstention = abstentionLabel(recommendation.abstentionCode)
  const simulated = adviceKindOf(recommendation) !== 'household' || meta !== null
  return (
    <styled.details data-group="recommendation-detail" mt="3">
      <summary className={disclosureSummary}>
        Détails
        <ChevronDownPixelIcon size={13} aria-hidden="true" className={disclosureChevron} />
      </summary>
      <div className={detailGrid}>
        {recommendation.why.length > 0 ? (
          <DetailBlock label="Pourquoi">
            <TextList items={recommendation.why} />
          </DetailBlock>
        ) : null}
        <DetailBlock label="Impôt et frais">
          <TaxAndFees recommendation={recommendation} />
        </DetailBlock>
        {abstention ? (
          <DetailBlock label="Abstention">
            <styled.p mt="1.5" color="foreground">
              {abstention}
            </styled.p>
          </DetailBlock>
        ) : null}
        {recommendation.sizing ? (
          <DetailBlock label="Poids">
            <styled.p mt="1.5" textStyle="financial" color="foreground">
              de {formatRatio(recommendation.sizing.fromWeight)} à{' '}
              {formatRatio(recommendation.sizing.toWeight)}
            </styled.p>
          </DetailBlock>
        ) : null}
        {recommendation.priceGuard ? (
          <DetailBlock label="Garde-fou de prix">
            <styled.p mt="1.5" display="flex" flexWrap="wrap" alignItems="baseline" columnGap="2">
              <Amount value={recommendation.priceGuard.referenceEur} />
              <styled.span textStyle="financial">
                ± {formatRatio(recommendation.priceGuard.collarPct)}
              </styled.span>
              <styled.span color="muted.foreground">
                au {formatDecisionDate(recommendation.priceGuard.asOf)}
              </styled.span>
            </styled.p>
          </DetailBlock>
        ) : null}
        {recommendation.risks.length > 0 ? (
          <DetailBlock label="Risques">
            <TextList items={recommendation.risks} />
          </DetailBlock>
        ) : null}
        <DetailBlock label="Hypothèses clés">
          <TextList items={adviceAssumptions(meta)} />
        </DetailBlock>
        <DetailBlock label="Pourquoi ce conseil pourrait être faux">
          <TextList items={adviceCaveats(recommendation, meta)} />
        </DetailBlock>
        {simulated || recommendation.alternativesRejected.length > 0 ? (
          <DetailBlock label="Alternatives, dont ne rien faire">
            <ul className={bulletList}>
              {simulated ? (
                <li>
                  <styled.span fontWeight="medium">Ne rien faire</styled.span>
                  <styled.span color="muted.foreground">
                    {' '}
                    : point de comparaison de chaque gain (0 €)
                  </styled.span>
                </li>
              ) : null}
              {recommendation.alternativesRejected.map(alternative => (
                <li key={alternative.action}>
                  <styled.span fontWeight="medium">{alternative.action}</styled.span>
                  {alternative.deltaCeNetEur === null ? null : (
                    <styled.span color="muted.foreground">
                      {' '}
                      (<Amount value={alternative.deltaCeNetEur} decimals={0} signed />)
                    </styled.span>
                  )}
                  <styled.span color="muted.foreground"> : {alternative.reason}</styled.span>
                </li>
              ))}
            </ul>
          </DetailBlock>
        ) : null}
      </div>
    </styled.details>
  )
}

function Field({
  label,
  children,
  htmlFor,
}: {
  label: string
  htmlFor: string
  children: ReactNode
}) {
  return (
    <styled.div display="flex" flexDirection="column" gap="1.5">
      <styled.label htmlFor={htmlFor} textStyle="xs" color="muted.foreground">
        {label}
      </styled.label>
      {children}
    </styled.div>
  )
}

const RESPONSE_ORDER: OwnerResponseKind[] = ['executed', 'modified', 'not_followed', 'acknowledged']

const REASON_OPTIONS = (Object.keys(NOT_FOLLOWED_REASON_LABEL) as NotFollowedReason[]).map(
  value => ({ value, label: NOT_FOLLOWED_REASON_LABEL[value] })
)

function OwnerResponseControls({ recommendation }: { recommendation: RecommendationViewDto }) {
  const queryClient = useQueryClient()
  const fieldId = useId()
  const [draft, setDraft] = useState<OwnerResponseDraft | null>(null)
  const [validationError, setValidationError] = useState<string | null>(null)
  const tradeFields = isTradeAction(recommendation.action)
  const mutation = useMutation({
    mutationFn: postRecommendationResponse,
    onSuccess: async () => {
      setDraft(null)
      await queryClient.invalidateQueries({ queryKey: intelligenceQueryKeys.all })
    },
  })

  const submit = (next: OwnerResponseDraft) => {
    const result = buildOwnerResponseBody(next, { tradeFields })
    if (!result.ok) {
      setValidationError(result.message)
      return
    }
    setValidationError(null)
    mutation.mutate({ recommendationId: recommendation.id, body: result.body })
  }

  const choose = (response: OwnerResponseKind) => {
    mutation.reset()
    setValidationError(null)
    // Acknowledging needs no detail: it is recorded at once.
    if (response === 'acknowledged') {
      setDraft(null)
      submit(emptyOwnerResponseDraft(response))
      return
    }
    setDraft(emptyOwnerResponseDraft(response))
  }

  const update = (patch: Partial<OwnerResponseDraft>) =>
    setDraft(current => (current ? { ...current, ...patch } : current))

  return (
    <styled.div mt="4" borderTopWidth="1px" borderColor="border/70" pt="4">
      <styled.div display="flex" flexWrap="wrap" alignItems="center" gap="2">
        <styled.p textStyle="xs" color="muted.foreground" mr="1" id={`${fieldId}-label`}>
          Votre réponse
        </styled.p>
        <styled.div
          role="group"
          aria-labelledby={`${fieldId}-label`}
          display="flex"
          flexWrap="wrap"
          gap="2"
        >
          {RESPONSE_ORDER.map(response => (
            <Button
              key={response}
              type="button"
              size="sm"
              variant={draft?.response === response ? 'soft' : 'outline'}
              minH="11"
              sm={{ minH: '8' }}
              disabled={mutation.isPending}
              aria-expanded={response === 'acknowledged' ? undefined : draft?.response === response}
              onClick={() => choose(response)}
            >
              {OWNER_RESPONSE_LABEL[response]}
            </Button>
          ))}
        </styled.div>
      </styled.div>

      {draft ? (
        <styled.form
          mt="4"
          spaceY="4"
          aria-label={`Réponse : ${OWNER_RESPONSE_LABEL[draft.response]}`}
          onSubmit={event => {
            event.preventDefault()
            submit(draft)
          }}
        >
          {isExecutionResponse(draft.response) ? (
            <styled.div
              display="grid"
              gap="3"
              sm={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}
              lg={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}
            >
              <Field label="Date d’exécution" htmlFor={`${fieldId}-date`}>
                <Input
                  id={`${fieldId}-date`}
                  type="date"
                  value={draft.executedOn}
                  onChange={event => update({ executedOn: event.target.value })}
                />
              </Field>
              {tradeFields ? (
                <>
                  <Field label="Quantité" htmlFor={`${fieldId}-quantity`}>
                    <Input
                      id={`${fieldId}-quantity`}
                      inputMode="decimal"
                      autoComplete="off"
                      value={draft.quantity}
                      onChange={event => update({ quantity: event.target.value })}
                    />
                  </Field>
                  <Field label="Prix unitaire (€)" htmlFor={`${fieldId}-price`}>
                    <Input
                      id={`${fieldId}-price`}
                      inputMode="decimal"
                      autoComplete="off"
                      value={draft.unitPriceEur}
                      onChange={event => update({ unitPriceEur: event.target.value })}
                    />
                  </Field>
                  <Field label="Montant (€)" htmlFor={`${fieldId}-amount`}>
                    <Input
                      id={`${fieldId}-amount`}
                      inputMode="decimal"
                      autoComplete="off"
                      value={draft.amountEur}
                      onChange={event => update({ amountEur: event.target.value })}
                    />
                  </Field>
                </>
              ) : null}
            </styled.div>
          ) : null}

          {draft.response === 'not_followed' ? (
            <styled.div display="flex" flexDirection="column" gap="1.5">
              <styled.p id={`${fieldId}-reason`} textStyle="xs" color="muted.foreground">
                Raison
              </styled.p>
              <SegmentedControl<NotFollowedReason | ''>
                aria-labelledby={`${fieldId}-reason`}
                options={REASON_OPTIONS}
                value={draft.reasonCode}
                onChange={reasonCode => update({ reasonCode })}
              />
            </styled.div>
          ) : null}

          <Field label="Note (facultative)" htmlFor={`${fieldId}-note`}>
            <Input
              id={`${fieldId}-note`}
              maxLength={NOTE_MAX_LENGTH}
              value={draft.note}
              onChange={event => update({ note: event.target.value })}
            />
          </Field>

          <styled.div display="flex" flexWrap="wrap" gap="2">
            <Button
              type="submit"
              size="sm"
              minH="11"
              sm={{ minH: '8' }}
              disabled={mutation.isPending}
            >
              {mutation.isPending ? 'Enregistrement' : 'Enregistrer'}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              minH="11"
              sm={{ minH: '8' }}
              disabled={mutation.isPending}
              onClick={() => {
                setDraft(null)
                setValidationError(null)
              }}
            >
              Annuler
            </Button>
          </styled.div>
        </styled.form>
      ) : null}

      {validationError ? (
        <styled.p mt="3" textStyle="xs" color="negative" role="alert">
          {validationError}
        </styled.p>
      ) : null}
      {mutation.isError ? (
        <styled.p mt="3" textStyle="xs" color="negative" role="alert">
          {toErrorMessage(mutation.error)}
        </styled.p>
      ) : null}
      {mutation.isSuccess && draft === null ? (
        <styled.output display="block" mt="3">
          <Status tone="positive" label="Réponse enregistrée" />
        </styled.output>
      ) : null}
    </styled.div>
  )
}

export function RecommendationCard({
  recommendation,
  canRespond,
  meta = null,
}: {
  recommendation: RecommendationViewDto
  canRespond: boolean
  /** The decision's comparison, for the assumptions and the evidence behind the advice. */
  meta?: MetaDecisionViewDto | null
}) {
  const titleId = useId()
  const kind = ADVICE_KIND_VIEW[adviceKindOf(recommendation)]
  const status = RECOMMENDATION_STATUS_VIEW[recommendation.status]
  const showAmount = recommendation.amountEur !== null || isTradeAction(recommendation.action)
  const severity = recommendation.flash ? FLASH_SEVERITY_VIEW[recommendation.flash.severity] : null
  const deadline = formatDecisionDate(recommendation.flash?.deadline ?? null)

  return (
    <article className={card} aria-labelledby={titleId}>
      <div className={cardHead}>
        <styled.div minW="0">
          <styled.div display="flex" flexWrap="wrap" alignItems="center" gap="2">
            <Badge variant="outline">{ACTION_LABEL[recommendation.action]}</Badge>
            {recommendation.instrument ? (
              <styled.span textStyle="sm" fontWeight="medium" color="foreground">
                {recommendation.instrument.name}
              </styled.span>
            ) : null}
            {recommendation.book === 'satellite' ? (
              <styled.span textStyle="xs" color="muted.foreground">
                Satellite
              </styled.span>
            ) : null}
            {recommendation.executionMode === 'simulation' ? (
              <Badge variant="secondary">Simulation</Badge>
            ) : null}
            <Status tone={kind.tone} label={`${kind.code} ${kind.label}`} />
          </styled.div>
          <styled.p
            id={titleId}
            mt="2"
            textStyle="sm"
            lineHeight="relaxed"
            color="foreground"
            maxW="2xl"
          >
            {recommendation.summary}
          </styled.p>
        </styled.div>
        <styled.div
          display="flex"
          flexShrink="0"
          flexDirection="row"
          alignItems="baseline"
          justifyContent="space-between"
          gap="3"
          sm={{ flexDirection: 'column', alignItems: 'flex-end' }}
        >
          {showAmount ? (
            <Amount
              value={recommendation.amountEur}
              decimals={0}
              unavailableLabel="Montant inconnu"
              textStyle="lg"
              fontWeight="medium"
            />
          ) : null}
          <Status tone={status.tone} label={status.label} />
        </styled.div>
      </div>

      <dl className={metaList}>
        <div>
          <dt className={detailLabel}>Quand</dt>
          <dd className={metaValue}>{timingLabel(recommendation.timing)}</dd>
        </div>
        <div>
          <dt className={detailLabel}>Gain vs ne rien faire</dt>
          <dd className={metaValue}>
            <GainRange recommendation={recommendation} />
          </dd>
        </div>
        <div>
          <dt className={detailLabel}>Fondement</dt>
          <dd className={metaValue}>{adviceEvidence(recommendation, meta)}</dd>
        </div>
        <div>
          <dt className={detailLabel}>Priorité</dt>
          <dd className={metaValue}>
            <styled.span textStyle="financial">{recommendation.priority}</styled.span>
          </dd>
        </div>
        {recommendation.flash && severity ? (
          <div>
            <dt className={detailLabel}>Flash</dt>
            <dd className={metaValue}>
              <Status
                tone={severity.tone}
                label={`${severity.label}, ${FLASH_CLASS_LABEL[recommendation.flash.flashClass].toLowerCase()}`}
              />
              {deadline ? (
                <styled.span display="block" mt="1" color="muted.foreground">
                  Échéance {deadline}
                </styled.span>
              ) : null}
            </dd>
          </div>
        ) : null}
        <div>
          <dt className={detailLabel}>Revue</dt>
          <dd className={metaValue}>{formatDecisionDate(recommendation.reviewAt)}</dd>
        </div>
      </dl>

      <RecommendationDetail recommendation={recommendation} meta={meta} />

      {canRespond ? <OwnerResponseControls recommendation={recommendation} /> : null}
    </article>
  )
}
