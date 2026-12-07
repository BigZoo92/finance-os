/**
 * HouseholdProfilePanel — what the owner declares about the household, and what each value
 * changes in the decision. Admin owners declare a new version (append-only, effective today);
 * the read view always shows the version in force.
 */
import type { DecisionSettingsDto } from '@finance-os/api-contract/intelligence'
import { styled } from '@finance-os/styled-system/jsx'
import { Amount, Button, Input, SegmentedControl, Status } from '@finance-os/ui/components'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { type ReactNode, useId, useState } from 'react'
import { UnavailableState } from '@/components/surfaces/unavailable-state'
import { postHouseholdProfile } from '@/features/intelligence/api'
import { formatDecisionDate, formatRatio } from '@/features/intelligence/labels'
import { intelligenceQueryKeys } from '@/features/intelligence/query-options'
import {
  buildHouseholdBody,
  type FieldErrors,
  HOUSEHOLD_NOTE_MAX_LENGTH,
  type Household,
  type HouseholdDraft,
  type HouseholdField,
  householdDraftFrom,
  INCOME_STABILITY_LABEL,
  type IncomeStability,
  RISK_TOLERANCE_LABEL,
  SETTING_EFFECT,
  settingsMutationErrorMessage,
  TRI_STATE_LABEL,
  type TriState,
  toTriState,
} from '@/features/intelligence/settings'
import { dividedList, mutedText, sectionTitle } from './decision-styles'
import {
  ChoiceField,
  describedBy,
  FormActions,
  FormAlert,
  FormField,
  fieldGrid,
  fieldHint,
  NumberInput,
  SettingRow,
  SettingsGroupLabel,
  versionForm,
} from './settings-shared'

const STABILITY_OPTIONS = (Object.keys(INCOME_STABILITY_LABEL) as IncomeStability[]).map(value => ({
  value,
  label: INCOME_STABILITY_LABEL[value],
}))

const TRI_STATE_OPTIONS = (['yes', 'no', 'unknown'] as const).map(value => ({
  value,
  label: TRI_STATE_LABEL[value],
}))

const RISK_OPTIONS = [
  ...(Object.keys(RISK_TOLERANCE_LABEL) as Array<keyof typeof RISK_TOLERANCE_LABEL>).map(value => ({
    value,
    label: RISK_TOLERANCE_LABEL[value],
  })),
  { value: 'unknown' as const, label: 'Non précisée' },
]

const NOT_DECLARED = 'Non déclaré'

const ratioOrUnknown = (value: number | null) =>
  value === null ? NOT_DECLARED : formatRatio(value)

function HouseholdReadView({ household }: { household: Household }) {
  return (
    <>
      <dl className={dividedList}>
        <SettingRow
          label="Dépenses essentielles par mois"
          value={<Amount value={household.essentialMonthlySpendEur} decimals={0} />}
          effect={SETTING_EFFECT.essentialMonthlySpend}
        />
        <SettingRow
          label="Revenus"
          value={INCOME_STABILITY_LABEL[household.incomeStability]}
          effect={SETTING_EFFECT.incomeStability}
        />
        <SettingRow
          label="Tampon imposé"
          value={
            household.bufferMonthsOverride === null ? (
              'Automatique'
            ) : (
              <styled.span textStyle="financial">{household.bufferMonthsOverride} mois</styled.span>
            )
          }
          effect={SETTING_EFFECT.bufferMonthsOverride}
        />
        <SettingRow
          label="Éligible au LEP"
          value={TRI_STATE_LABEL[toTriState(household.lepEligible)]}
          effect={SETTING_EFFECT.lepEligible}
        />
      </dl>
      <SettingsGroupLabel>{SETTING_EFFECT.notUsedYet}</SettingsGroupLabel>
      <styled.dl mt="1" className={dividedList}>
        <SettingRow
          label="Revenu net par mois"
          value={
            <Amount
              value={household.monthlyNetIncomeEur}
              decimals={0}
              unavailableLabel={NOT_DECLARED}
            />
          }
        />
        <SettingRow
          label="Tolérance au risque"
          value={
            household.riskTolerance ? RISK_TOLERANCE_LABEL[household.riskTolerance] : NOT_DECLARED
          }
        />
        <SettingRow
          label="Perte maximale tolérée"
          value={ratioOrUnknown(household.maxDrawdownTolerance)}
        />
        <SettingRow
          label="Taux marginal d’imposition"
          value={ratioOrUnknown(household.marginalTaxRate)}
        />
        <SettingRow
          label="Parts fiscales"
          value={household.taxParts === null ? NOT_DECLARED : String(household.taxParts)}
        />
      </styled.dl>
    </>
  )
}

function HouseholdForm({
  household,
  onDone,
  onSaved,
}: {
  household: Household | null
  onDone: () => void
  onSaved: (label: string) => void
}) {
  const id = useId()
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState<HouseholdDraft>(() => householdDraftFrom(household))
  const [errors, setErrors] = useState<FieldErrors<HouseholdField>>({})
  const mutation = useMutation({
    mutationFn: postHouseholdProfile,
    onSuccess: async () => {
      onDone()
      onSaved('Nouvelle version du foyer enregistrée')
      await queryClient.invalidateQueries({ queryKey: intelligenceQueryKeys.all })
    },
  })

  const update = <TKey extends keyof HouseholdDraft>(key: TKey, value: HouseholdDraft[TKey]) =>
    setDraft(current => ({ ...current, [key]: value }))

  const submit = () => {
    const result = buildHouseholdBody(draft)
    if (!result.ok) {
      setErrors(result.errors)
      return
    }
    setErrors({})
    mutation.mutate(result.body)
  }

  const fieldId = (name: string) => `${id}-${name}`
  const hasErrors = Object.keys(errors).length > 0

  return (
    <styled.form
      className={versionForm}
      aria-label="Nouvelle version du foyer"
      noValidate
      onSubmit={event => {
        event.preventDefault()
        submit()
      }}
    >
      <div>
        <styled.h3 textStyle="md" fontWeight="semibold" color="foreground">
          Nouvelle version du foyer
        </styled.h3>
        <styled.p mt="1" className={fieldHint}>
          Effective aujourd’hui. Les versions précédentes restent enregistrées.
        </styled.p>
      </div>

      <div className={fieldGrid}>
        <FormField
          id={fieldId('essential')}
          label="Dépenses essentielles par mois"
          hint={SETTING_EFFECT.essentialMonthlySpend}
          error={errors.essentialMonthlySpendEur}
        >
          <NumberInput
            id={fieldId('essential')}
            value={draft.essentialMonthlySpendEur}
            onChange={value => update('essentialMonthlySpendEur', value)}
            suffix="€"
            error={errors.essentialMonthlySpendEur}
            hint
          />
        </FormField>
        <FormField
          id={fieldId('buffer')}
          label="Tampon imposé (facultatif)"
          hint={SETTING_EFFECT.bufferMonthsOverride}
          error={errors.bufferMonthsOverride}
        >
          <NumberInput
            id={fieldId('buffer')}
            value={draft.bufferMonthsOverride}
            onChange={value => update('bufferMonthsOverride', value)}
            suffix="mois"
            error={errors.bufferMonthsOverride}
            hint
          />
        </FormField>
        <ChoiceField
          id={fieldId('stability')}
          label="Revenus"
          hint={SETTING_EFFECT.incomeStability}
          error={errors.incomeStability}
        >
          <SegmentedControl<IncomeStability | ''>
            aria-labelledby={`${fieldId('stability')}-label`}
            options={STABILITY_OPTIONS}
            value={draft.incomeStability}
            onChange={value => update('incomeStability', value)}
          />
        </ChoiceField>
        <ChoiceField id={fieldId('lep')} label="Éligible au LEP" hint={SETTING_EFFECT.lepEligible}>
          <SegmentedControl<TriState>
            aria-labelledby={`${fieldId('lep')}-label`}
            options={TRI_STATE_OPTIONS}
            value={draft.lepEligible}
            onChange={value => update('lepEligible', value)}
          />
        </ChoiceField>
      </div>

      <styled.fieldset spaceY="4">
        <styled.legend textStyle="xs" color="muted.foreground" mb="4">
          {SETTING_EFFECT.notUsedYet}
        </styled.legend>
        <div className={fieldGrid}>
          <FormField
            id={fieldId('income')}
            label="Revenu net par mois"
            error={errors.monthlyNetIncomeEur}
          >
            <NumberInput
              id={fieldId('income')}
              value={draft.monthlyNetIncomeEur}
              onChange={value => update('monthlyNetIncomeEur', value)}
              suffix="€"
              error={errors.monthlyNetIncomeEur}
              hint={false}
            />
          </FormField>
          <ChoiceField id={fieldId('risk')} label="Tolérance au risque">
            <SegmentedControl
              aria-labelledby={`${fieldId('risk')}-label`}
              options={RISK_OPTIONS}
              value={draft.riskTolerance}
              onChange={value => update('riskTolerance', value)}
            />
          </ChoiceField>
          <FormField
            id={fieldId('drawdown')}
            label="Perte maximale tolérée"
            error={errors.maxDrawdownTolerance}
          >
            <NumberInput
              id={fieldId('drawdown')}
              value={draft.maxDrawdownTolerancePct}
              onChange={value => update('maxDrawdownTolerancePct', value)}
              suffix="%"
              error={errors.maxDrawdownTolerance}
              hint={false}
            />
          </FormField>
          <FormField
            id={fieldId('tax-rate')}
            label="Taux marginal d’imposition"
            error={errors.marginalTaxRate}
          >
            <NumberInput
              id={fieldId('tax-rate')}
              value={draft.marginalTaxRatePct}
              onChange={value => update('marginalTaxRatePct', value)}
              suffix="%"
              error={errors.marginalTaxRate}
              hint={false}
            />
          </FormField>
          <FormField id={fieldId('tax-parts')} label="Parts fiscales" error={errors.taxParts}>
            <NumberInput
              id={fieldId('tax-parts')}
              value={draft.taxParts}
              onChange={value => update('taxParts', value)}
              suffix="parts"
              error={errors.taxParts}
              hint={false}
            />
          </FormField>
        </div>
      </styled.fieldset>

      <FormField id={fieldId('note')} label="Note (facultative)" error={errors.note}>
        <Input
          id={fieldId('note')}
          maxLength={HOUSEHOLD_NOTE_MAX_LENGTH}
          value={draft.note}
          onChange={event => update('note', event.target.value)}
          {...describedBy(fieldId('note'), errors.note ? { error: errors.note } : {})}
        />
      </FormField>

      {hasErrors ? <FormAlert>Corrigez les champs signalés.</FormAlert> : null}
      {mutation.isError ? (
        <FormAlert>{settingsMutationErrorMessage(mutation.error)}</FormAlert>
      ) : null}

      <FormActions
        submitLabel="Enregistrer la version"
        pending={mutation.isPending}
        onCancel={onDone}
      />
    </styled.form>
  )
}

export function HouseholdProfilePanel({
  settings,
  isError,
  onRetry,
  canEdit,
  onSaved,
  notice,
}: {
  settings: DecisionSettingsDto | undefined
  isError: boolean
  onRetry: () => void
  canEdit: boolean
  onSaved: (label: string) => void
  notice: ReactNode
}) {
  const [editing, setEditing] = useState(false)
  const household = settings?.household ?? null

  let status: ReactNode = null
  if (settings && household) {
    const since = formatDecisionDate(household.effectiveFrom) ?? household.effectiveFrom
    status =
      household.declaredBy === 'owner' ? (
        <Status tone="positive" label={`Déclaré le ${since}`} />
      ) : (
        <Status tone="attention" label={`Valeurs par défaut du ${since}`} />
      )
  } else if (settings) {
    status = <Status tone="attention" label={NOT_DECLARED} />
  }

  return (
    <section aria-labelledby="settings-household-title">
      <styled.div
        display="flex"
        flexWrap="wrap"
        alignItems="baseline"
        justifyContent="space-between"
        gap="3"
      >
        <styled.div display="flex" flexWrap="wrap" alignItems="baseline" gap="3">
          <h2 id="settings-household-title" className={sectionTitle}>
            Foyer
          </h2>
          {status}
        </styled.div>
        {canEdit && settings && !editing ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            minH="11"
            sm={{ minH: '8' }}
            onClick={() => setEditing(true)}
          >
            {household ? 'Déclarer une nouvelle version' : 'Déclarer le foyer'}
          </Button>
        ) : null}
      </styled.div>

      {notice}

      {settings === undefined ? (
        isError ? (
          <styled.div mt="4">
            <UnavailableState label="Foyer indisponible" onRetry={onRetry} />
          </styled.div>
        ) : (
          <styled.div mt="4">
            <Status tone="progress" label="Chargement du foyer" />
          </styled.div>
        )
      ) : (
        <>
          {isError ? (
            <styled.div mt="4">
              <UnavailableState
                label="Actualisation impossible, réglages précédents affichés"
                onRetry={onRetry}
              />
            </styled.div>
          ) : null}
          {household ? (
            <styled.div mt="3">
              <HouseholdReadView household={household} />
            </styled.div>
          ) : (
            <styled.p mt="3" maxW="2xl" className={mutedText}>
              Tant que vos dépenses essentielles sont inconnues, la décision s’abstient sur la
              liquidité.
            </styled.p>
          )}
          {canEdit && editing ? (
            <HouseholdForm
              household={household}
              onDone={() => setEditing(false)}
              onSaved={onSaved}
            />
          ) : null}
        </>
      )}
    </section>
  )
}
