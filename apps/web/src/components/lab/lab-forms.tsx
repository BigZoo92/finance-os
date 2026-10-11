/**
 * Lab forms (admin only): register a falsifiable hypothesis, answer one once its date has come,
 * and add a thesis. Every body is validated by the shared contract before it is sent; the writes
 * refresh the lab only, since the lab never changes a decision.
 */
import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { Button, Input, SegmentedControl } from '@finance-os/ui/components'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useId, useRef, useState } from 'react'
import {
  ChoiceField,
  describedBy,
  FormActions,
  FormAlert,
  FormField,
  fieldGrid,
  NumberInput,
  settingsTextarea,
  versionForm,
} from '@/components/investments/settings-shared'
import { postHypothesis, postHypothesisResolution, postThesis } from '@/features/intelligence/api'
import {
  buildHypothesisBody,
  buildResolutionBody,
  buildThesisBody,
  type CatalystDraft,
  EVIDENCE_MAX_LENGTH,
  emptyHypothesisDraft,
  emptyResolutionDraft,
  emptyThesisDraft,
  HYPOTHESIS_TEXT_MAX,
  type HypothesisDraft,
  type HypothesisField,
  labMutationErrorMessage,
  type ResolutionDraft,
  type ResolutionField,
  THESIS_LIST_MAX,
  THESIS_TEXT_MAX,
  type ThesisDraft,
  type ThesisField,
} from '@/features/intelligence/lab'
import { intelligenceQueryKeys } from '@/features/intelligence/query-options'
import type { FieldErrors } from '@/features/intelligence/settings'

const formTitle = css({ textStyle: 'md', fontWeight: 'semibold', color: 'foreground' })

const useLabInvalidation = () => {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: intelligenceQueryKeys.lab() })
}

/** A multi-line text control wired to its label, hint and error. */
function TextArea({
  id,
  value,
  onChange,
  maxLength,
  error,
  hint = false,
  rows = 3,
}: {
  id: string
  value: string
  onChange: (value: string) => void
  maxLength?: number
  error: string | undefined
  hint?: boolean
  rows?: number
}) {
  return (
    <textarea
      id={id}
      className={settingsTextarea}
      rows={rows}
      value={value}
      {...(maxLength ? { maxLength } : {})}
      onChange={event => onChange(event.target.value)}
      {...describedBy(id, { hint, ...(error ? { error } : {}) })}
    />
  )
}

// ---------------------------------------------------------------------------
// New hypothesis
// ---------------------------------------------------------------------------

export function HypothesisForm({
  today,
  onDone,
}: {
  today: string | null
  onDone: (saved: boolean) => void
}) {
  const id = useId()
  const invalidateLab = useLabInvalidation()
  const [draft, setDraft] = useState<HypothesisDraft>(emptyHypothesisDraft)
  const [errors, setErrors] = useState<FieldErrors<HypothesisField>>({})
  const mutation = useMutation({
    mutationFn: postHypothesis,
    onSuccess: async () => {
      onDone(true)
      await invalidateLab()
    },
  })

  const update = <TKey extends keyof HypothesisDraft>(key: TKey, value: HypothesisDraft[TKey]) =>
    setDraft(current => ({ ...current, [key]: value }))
  const fieldId = (name: string) => `${id}-${name}`

  const submit = () => {
    mutation.reset()
    const result = buildHypothesisBody(draft, { today })
    if (!result.ok) {
      setErrors(result.errors)
      return
    }
    setErrors({})
    mutation.mutate(result.body)
  }

  return (
    <styled.form
      className={versionForm}
      aria-label="Nouvelle hypothèse"
      noValidate
      onSubmit={event => {
        event.preventDefault()
        submit()
      }}
    >
      <div>
        <h3 className={formTitle}>Nouvelle hypothèse</h3>
        <styled.p mt="1" textStyle="xs" color="muted.foreground" lineHeight="relaxed">
          Énoncé, réfutation et probabilité sont figés avant l’issue, puis notés à la date de
          résolution.
        </styled.p>
      </div>
      <FormField id={fieldId('title')} label="Titre" error={errors.title}>
        <Input
          id={fieldId('title')}
          value={draft.title}
          maxLength={HYPOTHESIS_TEXT_MAX.title}
          autoComplete="off"
          onChange={event => update('title', event.target.value)}
          {...describedBy(fieldId('title'), errors.title ? { error: errors.title } : {})}
        />
      </FormField>
      <FormField id={fieldId('statement')} label="Énoncé" error={errors.statement}>
        <TextArea
          id={fieldId('statement')}
          value={draft.statement}
          maxLength={HYPOTHESIS_TEXT_MAX.statement}
          onChange={value => update('statement', value)}
          error={errors.statement}
        />
      </FormField>
      <FormField id={fieldId('falsification')} label="Réfutée si" error={errors.falsification}>
        <TextArea
          id={fieldId('falsification')}
          value={draft.falsification}
          maxLength={HYPOTHESIS_TEXT_MAX.statement}
          onChange={value => update('falsification', value)}
          error={errors.falsification}
        />
      </FormField>
      <div className={fieldGrid}>
        <FormField
          id={fieldId('probability')}
          label="Probabilité que l’énoncé se réalise"
          error={errors.probability}
        >
          <NumberInput
            id={fieldId('probability')}
            value={draft.probabilityPct}
            onChange={value => update('probabilityPct', value)}
            suffix="%"
            error={errors.probability}
            hint={false}
          />
        </FormField>
        <FormField id={fieldId('resolves-on')} label="Date de résolution" error={errors.resolvesOn}>
          <Input
            id={fieldId('resolves-on')}
            type="date"
            value={draft.resolvesOn}
            {...(today ? { min: today } : {})}
            onChange={event => update('resolvesOn', event.target.value)}
            {...describedBy(
              fieldId('resolves-on'),
              errors.resolvesOn ? { error: errors.resolvesOn } : {}
            )}
          />
        </FormField>
      </div>
      <FormField
        id={fieldId('criterion')}
        label="Critère de résolution"
        error={errors.resolutionCriterion}
      >
        <TextArea
          id={fieldId('criterion')}
          value={draft.resolutionCriterion}
          maxLength={HYPOTHESIS_TEXT_MAX.criterion}
          onChange={value => update('resolutionCriterion', value)}
          error={errors.resolutionCriterion}
          rows={2}
        />
      </FormField>

      {Object.keys(errors).length > 0 ? <FormAlert>Corrigez les champs signalés.</FormAlert> : null}
      {mutation.isError ? <FormAlert>{labMutationErrorMessage(mutation.error)}</FormAlert> : null}
      <FormActions
        submitLabel="Enregistrer l’hypothèse"
        pending={mutation.isPending}
        onCancel={() => onDone(false)}
      />
    </styled.form>
  )
}

// ---------------------------------------------------------------------------
// Resolution
// ---------------------------------------------------------------------------

const OCCURRED_OPTIONS = [
  { value: 'yes' as const, label: 'Réalisé' },
  { value: 'no' as const, label: 'Non réalisé' },
]

export function ResolutionForm({
  hypothesisId,
  title,
  onDone,
}: {
  hypothesisId: string
  title: string
  onDone: (saved: boolean) => void
}) {
  const id = useId()
  const invalidateLab = useLabInvalidation()
  const [draft, setDraft] = useState<ResolutionDraft>(emptyResolutionDraft)
  const [errors, setErrors] = useState<FieldErrors<ResolutionField>>({})
  const mutation = useMutation({
    mutationFn: postHypothesisResolution,
    onSuccess: async () => {
      onDone(true)
      await invalidateLab()
    },
  })

  const submit = () => {
    mutation.reset()
    const result = buildResolutionBody(draft)
    if (!result.ok) {
      setErrors(result.errors)
      return
    }
    setErrors({})
    mutation.mutate({ hypothesisId, body: result.body })
  }

  return (
    <styled.form
      className={versionForm}
      aria-label={`Résoudre ${title}`}
      noValidate
      onSubmit={event => {
        event.preventDefault()
        submit()
      }}
    >
      <ChoiceField id={`${id}-occurred`} label="Issue" error={errors.occurred}>
        <SegmentedControl<'yes' | 'no' | ''>
          aria-labelledby={`${id}-occurred-label`}
          options={OCCURRED_OPTIONS}
          value={draft.occurred}
          onChange={occurred => setDraft(current => ({ ...current, occurred }))}
        />
      </ChoiceField>
      <FormField id={`${id}-evidence`} label="Preuve" error={errors.evidence}>
        <TextArea
          id={`${id}-evidence`}
          value={draft.evidence}
          maxLength={EVIDENCE_MAX_LENGTH}
          onChange={evidence => setDraft(current => ({ ...current, evidence }))}
          error={errors.evidence}
          rows={2}
        />
      </FormField>
      {mutation.isError ? <FormAlert>{labMutationErrorMessage(mutation.error)}</FormAlert> : null}
      <FormActions
        submitLabel="Enregistrer la résolution"
        pending={mutation.isPending}
        onCancel={() => onDone(false)}
      />
    </styled.form>
  )
}

// ---------------------------------------------------------------------------
// New thesis
// ---------------------------------------------------------------------------

const LINES_HINT = 'Un élément par ligne.'

export function ThesisForm({ onDone }: { onDone: (saved: boolean) => void }) {
  const id = useId()
  const invalidateLab = useLabInvalidation()
  const [draft, setDraft] = useState<ThesisDraft>(emptyThesisDraft)
  const [errors, setErrors] = useState<FieldErrors<ThesisField>>({})
  const nextCatalystKey = useRef(0)
  const mutation = useMutation({
    mutationFn: postThesis,
    onSuccess: async () => {
      onDone(true)
      await invalidateLab()
    },
  })

  const update = <TKey extends keyof ThesisDraft>(key: TKey, value: ThesisDraft[TKey]) =>
    setDraft(current => ({ ...current, [key]: value }))
  const updateCatalyst = (index: number, patch: Partial<CatalystDraft>) =>
    update(
      'catalysts',
      draft.catalysts.map((catalyst, position) =>
        position === index ? { ...catalyst, ...patch } : catalyst
      )
    )
  const fieldId = (name: string) => `${id}-${name}`

  const submit = () => {
    mutation.reset()
    const result = buildThesisBody(draft)
    if (!result.ok) {
      setErrors(result.errors)
      return
    }
    setErrors({})
    mutation.mutate(result.body)
  }

  const lines = (
    field: 'assumptions' | 'invalidation' | 'evidenceFor' | 'evidenceAgainst',
    label: string,
    maxLength: number
  ) => (
    <FormField id={fieldId(field)} label={label} hint={LINES_HINT} error={errors[field]}>
      <TextArea
        id={fieldId(field)}
        value={draft[field]}
        maxLength={maxLength * THESIS_LIST_MAX}
        onChange={value => update(field, value)}
        error={errors[field]}
        hint
      />
    </FormField>
  )

  return (
    <styled.form
      className={versionForm}
      aria-label="Nouvelle thèse"
      noValidate
      onSubmit={event => {
        event.preventDefault()
        submit()
      }}
    >
      <h3 className={formTitle}>Nouvelle thèse</h3>
      <div className={fieldGrid}>
        <FormField id={fieldId('subject')} label="Sujet" error={errors.subject}>
          <Input
            id={fieldId('subject')}
            value={draft.subject}
            maxLength={THESIS_TEXT_MAX.subject}
            autoComplete="off"
            onChange={event => update('subject', event.target.value)}
            {...describedBy(fieldId('subject'), errors.subject ? { error: errors.subject } : {})}
          />
        </FormField>
        <FormField id={fieldId('review-by')} label="Revue au plus tard le" error={errors.reviewBy}>
          <Input
            id={fieldId('review-by')}
            type="date"
            value={draft.reviewBy}
            onChange={event => update('reviewBy', event.target.value)}
            {...describedBy(
              fieldId('review-by'),
              errors.reviewBy ? { error: errors.reviewBy } : {}
            )}
          />
        </FormField>
      </div>
      <FormField id={fieldId('claim')} label="Thèse" error={errors.claim}>
        <TextArea
          id={fieldId('claim')}
          value={draft.claim}
          maxLength={THESIS_TEXT_MAX.claim}
          onChange={value => update('claim', value)}
          error={errors.claim}
        />
      </FormField>
      <div className={fieldGrid}>
        {lines('assumptions', 'Hypothèses', THESIS_TEXT_MAX.line)}
        {lines('invalidation', 'Invalidée si', THESIS_TEXT_MAX.line)}
        {lines('evidenceFor', 'Éléments pour (facultatif)', THESIS_TEXT_MAX.evidence)}
        {lines('evidenceAgainst', 'Éléments contre (facultatif)', THESIS_TEXT_MAX.evidence)}
      </div>

      <styled.fieldset spaceY="3">
        <styled.legend textStyle="xs" color="muted.foreground" mb="3">
          Catalyseurs (facultatif)
        </styled.legend>
        {draft.catalysts.map((catalyst, index) => (
          <styled.div
            key={catalyst.key}
            display="grid"
            gap="2"
            sm={{ gridTemplateColumns: '11rem minmax(0, 1fr) auto', alignItems: 'center' }}
          >
            <Input
              type="date"
              aria-label={`Date du catalyseur ${index + 1}`}
              value={catalyst.date}
              onChange={event => updateCatalyst(index, { date: event.target.value })}
            />
            <Input
              aria-label={`Libellé du catalyseur ${index + 1}`}
              value={catalyst.label}
              maxLength={200}
              autoComplete="off"
              onChange={event => updateCatalyst(index, { label: event.target.value })}
            />
            <Button
              type="button"
              size="sm"
              variant="ghost"
              minH="11"
              sm={{ minH: '8' }}
              onClick={() =>
                update(
                  'catalysts',
                  draft.catalysts.filter((_, position) => position !== index)
                )
              }
            >
              Retirer
            </Button>
          </styled.div>
        ))}
        {errors.catalysts ? (
          <styled.p textStyle="xs" color="negative">
            {errors.catalysts}
          </styled.p>
        ) : null}
        {draft.catalysts.length < THESIS_LIST_MAX ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            minH="11"
            sm={{ minH: '8' }}
            onClick={() => {
              nextCatalystKey.current += 1
              update('catalysts', [
                ...draft.catalysts,
                { key: nextCatalystKey.current, date: '', label: '' },
              ])
            }}
          >
            Ajouter un catalyseur
          </Button>
        ) : null}
      </styled.fieldset>

      {Object.keys(errors).length > 0 ? <FormAlert>Corrigez les champs signalés.</FormAlert> : null}
      {mutation.isError ? <FormAlert>{labMutationErrorMessage(mutation.error)}</FormAlert> : null}
      <FormActions
        submitLabel="Enregistrer la thèse"
        pending={mutation.isPending}
        onCancel={() => onDone(false)}
      />
    </styled.form>
  )
}
