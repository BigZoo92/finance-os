/**
 * HeldInstrumentsPanel — every held instrument with the class the decision engine uses and where
 * that class comes from. Unclassified lines come first and stand out: while material value stays
 * unclassified, the engine proposes no allocation. Admin owners classify a line; each
 * classification is recorded as a new declaration.
 */
import type {
  HeldInstrumentDto,
  HeldInstrumentListDto,
} from '@finance-os/api-contract/intelligence'
import { css, cx } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import {
  Button,
  Input,
  SegmentedControl,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Status,
} from '@finance-os/ui/components'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { type ReactNode, useId, useState } from 'react'
import { UnavailableState } from '@/components/surfaces/unavailable-state'
import { postInstrumentClassification } from '@/features/intelligence/api'
import { intelligenceQueryKeys } from '@/features/intelligence/query-options'
import {
  ASSET_CLASS_LABEL,
  ASSET_CLASS_OPTIONS,
  buildClassificationBody,
  CLASSIFICATION_NOTE_MAX_LENGTH,
  CLASSIFICATION_SOURCE_LABEL,
  type ClassificationDraft,
  type ClassificationField,
  classificationDraftFrom,
  type FieldErrors,
  type InstrumentAssetClass,
  instrumentKindLabel,
  peaEligibilityLabel,
  SETTING_EFFECT,
  settingsMutationErrorMessage,
  type TriState,
} from '@/features/intelligence/settings'
import { mutedText, sectionTitle } from './decision-styles'
import {
  ChoiceField,
  describedBy,
  FormActions,
  FormAlert,
  FormField,
  fieldGrid,
  fieldHint,
} from './settings-shared'

const instrumentRow = css({
  py: '4',
  borderBottomWidth: '1px',
  borderColor: 'border/70',
  _last: { borderBottomWidth: '0' },
})

// Unclassified lines carry a warning rule, so the state never rests on color alone.
const unclassifiedRow = css({ borderLeftWidth: '2px', borderLeftColor: 'warning', pl: '3' })

const rowGrid = css({
  display: 'grid',
  gap: '3',
  md: {
    gridTemplateColumns: 'minmax(0, 1.2fr) minmax(0, 1fr) auto',
    alignItems: 'start',
    gap: '6',
  },
})

const metaLine = css({
  mt: '1',
  display: 'flex',
  flexWrap: 'wrap',
  columnGap: '4',
  rowGap: '1',
  textStyle: 'xs',
  color: 'muted.foreground',
})

const factList = css({
  display: 'flex',
  flexDirection: 'column',
  gap: '1',
  textStyle: 'xs',
  color: 'muted.foreground',
})

const BROAD_INDEX_OPTIONS = [
  { value: 'yes' as const, label: 'Oui' },
  { value: 'no' as const, label: 'Non' },
]

const PEA_OPTIONS = [
  { value: 'yes' as const, label: 'Éligible' },
  { value: 'no' as const, label: 'Non éligible' },
  { value: 'unknown' as const, label: 'Inconnue' },
]

const accountsLabel = (count: number) =>
  count === 0 ? null : `${count} compte${count > 1 ? 's' : ''}`

function ClassificationForm({
  item,
  onDone,
  onSaved,
}: {
  item: HeldInstrumentDto
  onDone: () => void
  onSaved: (label: string) => void
}) {
  const id = useId()
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState<ClassificationDraft>(() => classificationDraftFrom(item))
  const [errors, setErrors] = useState<FieldErrors<ClassificationField>>({})
  const mutation = useMutation({
    mutationFn: postInstrumentClassification,
    onSuccess: async () => {
      onDone()
      onSaved('Classification enregistrée')
      await queryClient.invalidateQueries({ queryKey: intelligenceQueryKeys.all })
    },
  })

  const update = <TKey extends keyof ClassificationDraft>(
    key: TKey,
    value: ClassificationDraft[TKey]
  ) => setDraft(current => ({ ...current, [key]: value }))

  const submit = () => {
    const result = buildClassificationBody(draft)
    if (!result.ok) {
      setErrors(result.errors)
      return
    }
    setErrors({})
    mutation.mutate({ instrumentId: item.instrumentId, body: result.body })
  }

  const fieldId = (name: string) => `${id}-${name}`

  return (
    <styled.form
      mt="4"
      spaceY="4"
      rounded="surface"
      borderWidth="1px"
      borderColor="border/70"
      bg="surface.1"
      px="4"
      py="4"
      aria-label={`Classer ${item.name}`}
      noValidate
      onSubmit={event => {
        event.preventDefault()
        submit()
      }}
    >
      <div className={fieldGrid}>
        <FormField
          id={fieldId('class')}
          label="Classe d’actifs"
          hint={SETTING_EFFECT.assetClass}
          error={errors.assetClass}
        >
          <Select
            value={draft.assetClass}
            onValueChange={value => update('assetClass', value as InstrumentAssetClass)}
          >
            <SelectTrigger
              id={fieldId('class')}
              h="10"
              w="full"
              {...describedBy(fieldId('class'), {
                hint: true,
                ...(errors.assetClass ? { error: errors.assetClass } : {}),
              })}
            >
              <SelectValue placeholder="Choisir une classe" />
            </SelectTrigger>
            <SelectContent>
              {ASSET_CLASS_OPTIONS.map(value => (
                <SelectItem key={value} value={value}>
                  {ASSET_CLASS_LABEL[value]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
        <FormField id={fieldId('note')} label="Note (facultative)" error={errors.note}>
          <Input
            id={fieldId('note')}
            maxLength={CLASSIFICATION_NOTE_MAX_LENGTH}
            value={draft.note}
            onChange={event => update('note', event.target.value)}
            {...describedBy(fieldId('note'), errors.note ? { error: errors.note } : {})}
          />
        </FormField>
        <ChoiceField
          id={fieldId('broad')}
          label="Fonds indiciel large"
          hint={SETTING_EFFECT.isBroadIndex}
        >
          <SegmentedControl<'yes' | 'no'>
            aria-labelledby={`${fieldId('broad')}-label`}
            options={BROAD_INDEX_OPTIONS}
            value={draft.isBroadIndex}
            onChange={value => update('isBroadIndex', value)}
          />
        </ChoiceField>
        <ChoiceField id={fieldId('pea')} label="Éligibilité PEA" hint={SETTING_EFFECT.peaEligible}>
          <SegmentedControl<TriState>
            aria-labelledby={`${fieldId('pea')}-label`}
            options={PEA_OPTIONS}
            value={draft.peaEligible}
            onChange={value => update('peaEligible', value)}
          />
        </ChoiceField>
      </div>

      {Object.keys(errors).length > 0 ? <FormAlert>Corrigez les champs signalés.</FormAlert> : null}
      {mutation.isError ? (
        <FormAlert>{settingsMutationErrorMessage(mutation.error)}</FormAlert>
      ) : null}

      <FormActions
        submitLabel="Enregistrer la classification"
        pending={mutation.isPending}
        onCancel={onDone}
      />
    </styled.form>
  )
}

function InstrumentRow({
  item,
  canEdit,
  editing,
  onEdit,
  onDone,
  onSaved,
}: {
  item: HeldInstrumentDto
  canEdit: boolean
  editing: boolean
  onEdit: () => void
  onDone: () => void
  onSaved: (label: string) => void
}) {
  const unclassified = item.assetClass === 'unclassified'
  const kind = instrumentKindLabel(item.kind)
  const accounts = accountsLabel(item.accountIds.length)
  return (
    <li className={cx(instrumentRow, unclassified ? unclassifiedRow : undefined)}>
      <div className={rowGrid}>
        <styled.div minW="0">
          <styled.p textStyle="sm" fontWeight="medium" color="foreground">
            {item.name}
          </styled.p>
          <div className={metaLine}>
            {item.isin ? <styled.span textStyle="financial">{item.isin}</styled.span> : null}
            {kind ? <span>{kind}</span> : null}
            {accounts ? <span>{accounts}</span> : null}
          </div>
        </styled.div>
        <div className={factList}>
          {unclassified ? (
            <Status tone="attention" label="Non classé" />
          ) : (
            <styled.span textStyle="sm" color="foreground">
              {ASSET_CLASS_LABEL[item.assetClass]}
            </styled.span>
          )}
          {item.isBroadIndex ? <span>Fonds indiciel large</span> : null}
          <span>{peaEligibilityLabel(item.peaEligible)}</span>
          <span>Source : {CLASSIFICATION_SOURCE_LABEL[item.source]}</span>
        </div>
        {canEdit && !editing ? (
          <Button
            type="button"
            size="sm"
            variant={unclassified ? 'default' : 'outline'}
            minH="11"
            sm={{ minH: '8' }}
            justifySelf="start"
            aria-label={`${unclassified ? 'Classer' : 'Reclasser'} ${item.name}`}
            onClick={onEdit}
          >
            {unclassified ? 'Classer' : 'Reclasser'}
          </Button>
        ) : null}
      </div>
      {canEdit && editing ? (
        <ClassificationForm item={item} onDone={onDone} onSaved={onSaved} />
      ) : null}
    </li>
  )
}

export function HeldInstrumentsPanel({
  list,
  isError,
  onRetry,
  canEdit,
  onSaved,
  notice,
}: {
  list: HeldInstrumentListDto | undefined
  isError: boolean
  onRetry: () => void
  canEdit: boolean
  onSaved: (label: string) => void
  notice: ReactNode
}) {
  const [editingId, setEditingId] = useState<string | null>(null)
  const unclassifiedCount =
    list?.items.filter(item => item.assetClass === 'unclassified').length ?? 0

  let status: ReactNode = null
  if (list && list.items.length > 0) {
    status =
      unclassifiedCount > 0 ? (
        <Status
          tone="attention"
          label={`${unclassifiedCount} non classé${unclassifiedCount > 1 ? 's' : ''}`}
        />
      ) : (
        <Status tone="positive" label="Tous classés" />
      )
  }

  let body: ReactNode
  if (list === undefined) {
    body = isError ? (
      <UnavailableState label="Instruments indisponibles" onRetry={onRetry} />
    ) : (
      <Status tone="progress" label="Chargement des instruments" />
    )
  } else if (list.items.length === 0) {
    body = <p className={mutedText}>Aucun instrument détenu.</p>
  } else {
    body = (
      <>
        {isError ? (
          <styled.div mb="3">
            <UnavailableState
              label="Actualisation impossible, liste précédente affichée"
              onRetry={onRetry}
            />
          </styled.div>
        ) : null}
        {unclassifiedCount > 0 ? (
          <styled.p mb="2" maxW="2xl" className={fieldHint}>
            Tant qu’une valeur notable reste non classée, aucune allocation n’est proposée.
          </styled.p>
        ) : null}
        <ul>
          {list.items.map(item => (
            <InstrumentRow
              key={item.instrumentId}
              item={item}
              canEdit={canEdit}
              editing={editingId === item.instrumentId}
              onEdit={() => setEditingId(item.instrumentId)}
              onDone={() => setEditingId(null)}
              onSaved={onSaved}
            />
          ))}
        </ul>
      </>
    )
  }

  return (
    <section aria-labelledby="settings-instruments-title">
      <styled.div display="flex" flexWrap="wrap" alignItems="baseline" gap="3">
        <h2 id="settings-instruments-title" className={sectionTitle}>
          Instruments détenus
        </h2>
        {status}
      </styled.div>
      {notice}
      <styled.div mt="4">{body}</styled.div>
    </section>
  )
}
