/**
 * InvestmentPolicyPanel — the policy the next decision applies: core targets and bands, the
 * single-line cap, the crypto budget and the minimum gain worth an action. Until the owner
 * approves one, the engine runs on the default policy, shown as not approved. The satellite
 * stays at 0. Approving records a new version effective today; earlier ones stay recorded.
 */
import type { DecisionSettingsDto } from '@finance-os/api-contract/intelligence'
import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { Amount, Button, Status } from '@finance-os/ui/components'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { type ReactNode, useId, useState } from 'react'
import { UnavailableState } from '@/components/surfaces/unavailable-state'
import { postInvestmentPolicy } from '@/features/intelligence/api'
import { formatDecisionDate, formatRatio } from '@/features/intelligence/labels'
import { intelligenceQueryKeys } from '@/features/intelligence/query-options'
import {
  ASSET_CLASS_LABEL,
  buildPolicyBody,
  CORE_CLASSES,
  type CoreClass,
  coreTargetTotalPercent,
  type FieldErrors,
  type Policy,
  type PolicyDraft,
  type PolicyField,
  policyDraftFrom,
  RATIONALE_MAX_LENGTH,
  SETTING_EFFECT,
  settingsMutationErrorMessage,
} from '@/features/intelligence/settings'
import { detailLabel, dividedList, mutedText, sectionTitle } from './decision-styles'
import {
  describedBy,
  FormActions,
  FormAlert,
  FormField,
  fieldGrid,
  fieldHint,
  NumberInput,
  SettingRow,
  settingsTextarea,
  versionForm,
} from './settings-shared'

const POINTS_FORMAT = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 })

/** A band is an absolute tolerance: 0.05 around a 60 % target reads `± 5 points`. */
const formatPoints = (ratio: number) => `± ${POINTS_FORMAT.format(ratio * 100)} points`

const targetRow = css({
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr) auto',
  alignItems: 'baseline',
  gap: '4',
  py: '3',
})

const targetFormRow = css({
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)',
  alignItems: 'center',
  gap: '3',
  py: '2',
  md: { gridTemplateColumns: '12rem minmax(0, 9rem) minmax(0, 9rem)', gap: '4' },
})

function CoreTargets({ policy }: { policy: Policy }) {
  const classes = CORE_CLASSES.filter(assetClass => policy.coreTargets[assetClass] !== undefined)
  return (
    <div>
      <p className={detailLabel}>Socle</p>
      {classes.length === 0 ? (
        <styled.p mt="2" className={mutedText}>
          Aucune cible définie.
        </styled.p>
      ) : (
        <styled.dl mt="1" className={dividedList}>
          {classes.map(assetClass => {
            const band = policy.bands[assetClass]
            return (
              <div key={assetClass} className={targetRow}>
                <styled.dt textStyle="sm" color="foreground">
                  {ASSET_CLASS_LABEL[assetClass]}
                </styled.dt>
                <styled.dd textAlign="right" textStyle="sm">
                  <styled.span textStyle="financial" fontWeight="medium" color="foreground">
                    {formatRatio(policy.coreTargets[assetClass] ?? 0)}
                  </styled.span>
                  <styled.span display="block" textStyle="xs" color="muted.foreground">
                    {band === undefined ? 'Bande par défaut' : formatPoints(band)}
                  </styled.span>
                </styled.dd>
              </div>
            )
          })}
        </styled.dl>
      )}
      <styled.p mt="2" className={fieldHint}>
        {SETTING_EFFECT.coreTargets}
      </styled.p>
    </div>
  )
}

function PolicyReadView({ policy }: { policy: Policy }) {
  return (
    <styled.div
      display="grid"
      gap="8"
      lg={{ gridTemplateColumns: 'minmax(0, 20rem) minmax(0, 1fr)', alignItems: 'start' }}
    >
      <CoreTargets policy={policy} />
      <div>
        <dl className={dividedList}>
          <SettingRow
            label="Plafond par ligne"
            value={
              <>
                <styled.span textStyle="financial">{formatRatio(policy.singleLineCap)}</styled.span>
                <styled.span
                  display="block"
                  textStyle="xs"
                  fontWeight="normal"
                  color="muted.foreground"
                >
                  toléré jusqu’à {formatRatio(policy.singleLineCap + policy.singleLineBand)}
                </styled.span>
              </>
            }
            effect={SETTING_EFFECT.singleLine}
          />
          <SettingRow
            label="Budget crypto"
            value={<styled.span textStyle="financial">{formatRatio(policy.cryptoCap)}</styled.span>}
            effect={SETTING_EFFECT.cryptoCap}
          />
          <SettingRow
            label="Satellite"
            value={
              <styled.span textStyle="financial">{formatRatio(policy.satelliteCap)}</styled.span>
            }
            effect={SETTING_EFFECT.satellite}
          />
          <SettingRow
            label="Gain minimal par action"
            value={<Amount value={policy.minActionGainEur} decimals={0} />}
            effect={SETTING_EFFECT.minActionGain}
          />
        </dl>
        <styled.div mt="4">
          <p className={detailLabel}>Justification</p>
          <styled.p mt="1.5" maxW="2xl" className={mutedText}>
            {policy.rationale}
          </styled.p>
        </styled.div>
      </div>
    </styled.div>
  )
}

function TargetTotal({ draft }: { draft: PolicyDraft }) {
  const total = coreTargetTotalPercent(draft)
  const label =
    total === null
      ? 'Total illisible'
      : total === 100
        ? 'Total : 100 %'
        : `Total : ${POINTS_FORMAT.format(total)} %, il doit faire 100 %`
  return (
    <styled.output display="block" mt="3" aria-live="polite">
      <Status tone={total === 100 ? 'positive' : 'attention'} label={label} />
    </styled.output>
  )
}

function PolicyForm({
  policy,
  onDone,
  onSaved,
}: {
  policy: Policy | null
  onDone: () => void
  onSaved: (label: string) => void
}) {
  const id = useId()
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState<PolicyDraft>(() => policyDraftFrom(policy))
  const [errors, setErrors] = useState<FieldErrors<PolicyField>>({})
  const mutation = useMutation({
    mutationFn: postInvestmentPolicy,
    onSuccess: async () => {
      onDone()
      onSaved('Nouvelle politique validée')
      await queryClient.invalidateQueries({ queryKey: intelligenceQueryKeys.all })
    },
  })

  const update = <TKey extends keyof PolicyDraft>(key: TKey, value: PolicyDraft[TKey]) =>
    setDraft(current => ({ ...current, [key]: value }))
  const updateClass = (field: 'targets' | 'bands', assetClass: CoreClass, value: string) =>
    setDraft(current => ({ ...current, [field]: { ...current[field], [assetClass]: value } }))

  const submit = () => {
    const result = buildPolicyBody(draft)
    if (!result.ok) {
      setErrors(result.errors)
      return
    }
    setErrors({})
    mutation.mutate(result.body)
  }

  const fieldId = (name: string) => `${id}-${name}`
  const coreErrorId = `${id}-core-error`
  const coreError = errors.coreTargets ?? errors.bands
  const hasErrors = Object.keys(errors).length > 0

  return (
    <styled.form
      className={versionForm}
      aria-label="Nouvelle politique"
      noValidate
      onSubmit={event => {
        event.preventDefault()
        submit()
      }}
    >
      <div>
        <styled.h3 textStyle="md" fontWeight="semibold" color="foreground">
          Nouvelle politique
        </styled.h3>
        <styled.p mt="1" className={fieldHint}>
          Effective aujourd’hui. Les politiques précédentes restent enregistrées.
        </styled.p>
      </div>

      <fieldset>
        <styled.legend className={detailLabel}>Socle</styled.legend>
        <styled.p mt="1" className={fieldHint}>
          {SETTING_EFFECT.coreTargets} Une classe sans cible n’en fait pas partie.
        </styled.p>
        <styled.div mt="2" className={dividedList}>
          <div className={targetFormRow} aria-hidden="true">
            <styled.span display="none" md={{ display: 'block' }} />
            <styled.span textStyle="xs" color="muted.foreground">
              Cible
            </styled.span>
            <styled.span textStyle="xs" color="muted.foreground">
              Bande
            </styled.span>
          </div>
          {CORE_CLASSES.map(assetClass => {
            const label = ASSET_CLASS_LABEL[assetClass]
            return (
              <div key={assetClass} className={targetFormRow}>
                <styled.span
                  gridColumn="1 / -1"
                  textStyle="sm"
                  color="foreground"
                  md={{ gridColumn: 'auto' }}
                >
                  {label}
                </styled.span>
                <NumberInput
                  id={fieldId(`target-${assetClass}`)}
                  aria-label={`Cible ${label}`}
                  value={draft.targets[assetClass]}
                  onChange={value => updateClass('targets', assetClass, value)}
                  suffix="%"
                  error={errors.coreTargets}
                  errorId={coreErrorId}
                  hint={false}
                />
                <NumberInput
                  id={fieldId(`band-${assetClass}`)}
                  aria-label={`Bande ${label}`}
                  value={draft.bands[assetClass]}
                  onChange={value => updateClass('bands', assetClass, value)}
                  suffix="points"
                  error={errors.bands}
                  errorId={coreErrorId}
                  hint={false}
                />
              </div>
            )
          })}
        </styled.div>
        <TargetTotal draft={draft} />
        {coreError ? (
          <styled.p id={coreErrorId} mt="2" textStyle="xs" color="negative">
            {coreError}
          </styled.p>
        ) : null}
      </fieldset>

      <div className={fieldGrid}>
        <FormField
          id={fieldId('line-cap')}
          label="Plafond par ligne"
          hint={SETTING_EFFECT.singleLine}
          error={errors.singleLineCap}
        >
          <NumberInput
            id={fieldId('line-cap')}
            value={draft.singleLineCapPct}
            onChange={value => update('singleLineCapPct', value)}
            suffix="%"
            error={errors.singleLineCap}
            hint
          />
        </FormField>
        <FormField
          id={fieldId('line-band')}
          label="Tolérance par ligne"
          hint="Ajoutée au plafond avant qu’une réduction soit proposée."
          error={errors.singleLineBand}
        >
          <NumberInput
            id={fieldId('line-band')}
            value={draft.singleLineBandPct}
            onChange={value => update('singleLineBandPct', value)}
            suffix="points"
            error={errors.singleLineBand}
            hint
          />
        </FormField>
        <FormField
          id={fieldId('crypto')}
          label="Budget crypto"
          hint={SETTING_EFFECT.cryptoCap}
          error={errors.cryptoCap}
        >
          <NumberInput
            id={fieldId('crypto')}
            value={draft.cryptoCapPct}
            onChange={value => update('cryptoCapPct', value)}
            suffix="%"
            error={errors.cryptoCap}
            hint
          />
        </FormField>
        <FormField
          id={fieldId('min-gain')}
          label="Gain minimal par action"
          hint={SETTING_EFFECT.minActionGain}
          error={errors.minActionGainEur}
        >
          <NumberInput
            id={fieldId('min-gain')}
            value={draft.minActionGainEur}
            onChange={value => update('minActionGainEur', value)}
            suffix="€"
            error={errors.minActionGainEur}
            hint
          />
        </FormField>
        <div>
          <p className={detailLabel}>Satellite</p>
          <styled.p mt="1.5" textStyle="financial" fontSize="sm" color="foreground">
            0 %
          </styled.p>
          <styled.p mt="1" className={fieldHint}>
            {SETTING_EFFECT.satellite}
          </styled.p>
        </div>
      </div>

      <FormField id={fieldId('rationale')} label="Justification" error={errors.rationale}>
        <textarea
          id={fieldId('rationale')}
          rows={3}
          maxLength={RATIONALE_MAX_LENGTH}
          value={draft.rationale}
          onChange={event => update('rationale', event.target.value)}
          className={settingsTextarea}
          {...describedBy(
            fieldId('rationale'),
            errors.rationale ? { error: errors.rationale } : {}
          )}
        />
      </FormField>

      {hasErrors ? <FormAlert>Corrigez les champs signalés.</FormAlert> : null}
      {mutation.isError ? (
        <FormAlert>{settingsMutationErrorMessage(mutation.error)}</FormAlert>
      ) : null}

      <FormActions
        submitLabel="Valider la politique"
        pending={mutation.isPending}
        onCancel={onDone}
      />
    </styled.form>
  )
}

export function InvestmentPolicyPanel({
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
  const policy = settings?.policy ?? null

  let status: ReactNode = null
  if (settings && policy?.approvedBy === 'owner') {
    const since = formatDecisionDate(policy.effectiveFrom)
    status = (
      <Status tone="positive" label={since ? `Validée par vous le ${since}` : 'Validée par vous'} />
    )
  } else if (settings && policy) {
    status = <Status tone="attention" label="Politique par défaut, non validée" />
  } else if (settings) {
    status = <Status tone="attention" label="Aucune politique en vigueur" />
  }

  return (
    <section aria-labelledby="settings-policy-title">
      <styled.div
        display="flex"
        flexWrap="wrap"
        alignItems="baseline"
        justifyContent="space-between"
        gap="3"
      >
        <styled.div display="flex" flexWrap="wrap" alignItems="baseline" gap="3">
          <h2 id="settings-policy-title" className={sectionTitle}>
            Politique d’investissement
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
            {policy?.approvedBy === 'owner'
              ? 'Valider une nouvelle politique'
              : 'Valider une politique'}
          </Button>
        ) : null}
      </styled.div>

      {notice}

      {settings === undefined ? (
        <styled.div mt="4">
          {isError ? (
            <UnavailableState label="Politique indisponible" onRetry={onRetry} />
          ) : (
            <Status tone="progress" label="Chargement de la politique" />
          )}
        </styled.div>
      ) : (
        <>
          {policy ? (
            <styled.div mt="4">
              <PolicyReadView policy={policy} />
            </styled.div>
          ) : (
            <styled.p mt="3" className={mutedText}>
              La décision ne peut pas allouer sans politique.
            </styled.p>
          )}
          {canEdit && editing ? (
            <PolicyForm policy={policy} onDone={() => setEditing(false)} onSaved={onSaved} />
          ) : null}
        </>
      )}
    </section>
  )
}
