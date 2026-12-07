import type { TariffVersion } from '@finance-os/home/contracts'
import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { Button, Input, SegmentedControl } from '@finance-os/ui/components'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Panel } from '@/components/surfaces/panel'
import { deleteHomeTariff, postHomeTariff } from '../api'
import { homeQueryKeys } from '../query-options'
import { buildTariffInput, emptyTariffDraft, type TariffDraft, type TaxDraft } from '../tariff-form'
import { formatDayShort, formatEuros } from '../view-model'

/**
 * Tariff versions (estimation input, never a supplier price claim). Visitors
 * see the fictional demo versions read-only; the owner adds and retires
 * versions. Each change invalidates the overview so costs follow.
 */

const table = css({
  w: 'full',
  minW: '560px',
  fontSize: 'sm',
  borderCollapse: 'collapse',
  '& th, & td': {
    py: '2',
    pr: '3',
    textAlign: 'left',
    borderBottomWidth: '1px',
    borderColor: 'border/50',
  },
  '& th': { textStyle: 'microLabel', color: 'muted.foreground', fontWeight: 'normal' },
  '& td:first-of-type': { minW: '48' },
})
const numeric = css({
  fontFamily: 'mono',
  fontVariantNumeric: 'tabular-nums',
  whiteSpace: 'nowrap',
})
const fieldGrid = css({
  display: 'grid',
  gap: '3',
  gridTemplateColumns: '1fr',
  sm: { gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' },
  mt: '4',
})
const label = css({ display: 'grid', gap: '1', fontSize: 'xs', color: 'muted.foreground' })
const errorText = css({ fontSize: 'xs', color: 'negative' })
const select = css({
  h: '9',
  rounded: 'control',
  borderWidth: '1px',
  borderColor: 'border',
  bg: 'transparent',
  px: '2',
  fontSize: 'sm',
})

type TextField = Exclude<keyof TariffDraft, 'taxes' | 'option'>

const priceSummary = (version: TariffVersion) =>
  version.option === 'base'
    ? `Base ${formatEuros(version.basePriceMicroEurPerKwh)}/kWh`
    : `HP ${formatEuros(version.peakPriceMicroEurPerKwh)}, HC ${formatEuros(version.offPeakPriceMicroEurPerKwh)}/kWh`

function Field({
  name,
  title,
  error,
  children,
}: {
  name: string
  title: string
  error: string | undefined
  children: React.ReactNode
}) {
  return (
    <label className={label} htmlFor={name}>
      {title}
      {children}
      {error ? <span className={errorText}>{error}</span> : null}
    </label>
  )
}

function TariffForm({ today, onDone }: { today: string; onDone: () => void }) {
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState<TariffDraft>(() => emptyTariffDraft(today))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const mutation = useMutation({
    mutationFn: postHomeTariff,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: homeQueryKeys.all })
      onDone()
    },
  })
  const set = <K extends keyof TariffDraft>(key: K, value: TariffDraft[K]) =>
    setDraft(current => ({ ...current, [key]: value }))
  const setTax = (index: number, patch: Partial<TaxDraft>) =>
    setDraft(current => ({
      ...current,
      taxes: current.taxes.map((tax, i) => (i === index ? { ...tax, ...patch } : tax)),
    }))

  const input = (
    name: TextField,
    title: string,
    props: { inputMode?: 'decimal' | 'numeric'; type?: string; placeholder?: string } = {}
  ) => (
    <Field name={`tariff-${name}`} title={title} error={errors[name]}>
      <Input
        id={`tariff-${name}`}
        value={draft[name]}
        aria-invalid={errors[name] ? true : undefined}
        onChange={event => set(name, event.target.value)}
        {...props}
      />
    </Field>
  )

  return (
    <form
      onSubmit={event => {
        event.preventDefault()
        const result = buildTariffInput(draft)
        if (!result.ok) {
          setErrors(result.errors)
          return
        }
        setErrors({})
        mutation.mutate(result.value)
      }}
    >
      <styled.div mt="4">
        <SegmentedControl
          aria-label="Option tarifaire"
          size="sm"
          value={draft.option}
          onChange={value => set('option', value)}
          options={[
            { value: 'base', label: 'Base' },
            { value: 'hphc', label: 'Heures pleines et creuses' },
          ]}
        />
      </styled.div>
      <div className={fieldGrid}>
        {input('label', 'Nom', { placeholder: 'Mon contrat' })}
        {input('effectiveFrom', 'Date d’effet', { type: 'date' })}
        {input('subscribedPowerKva', 'Puissance (kVA)', { inputMode: 'numeric' })}
        {input('subscriptionEurPerMonth', 'Abonnement (€ par mois)', { inputMode: 'decimal' })}
        {draft.option === 'base' ? (
          input('basePriceEurPerKwh', 'Prix (€ par kWh)', { inputMode: 'decimal' })
        ) : (
          <>
            {input('peakPriceEurPerKwh', 'Heures pleines (€ par kWh)', { inputMode: 'decimal' })}
            {input('offPeakPriceEurPerKwh', 'Heures creuses (€ par kWh)', { inputMode: 'decimal' })}
            {input('offPeakStart', 'Début heures creuses', { type: 'time' })}
            {input('offPeakEnd', 'Fin heures creuses', { type: 'time' })}
            {input('fallbackOffPeakSharePct', 'Part HC sans courbe (%)', { inputMode: 'decimal' })}
          </>
        )}
      </div>
      <styled.div mt="4" display="grid" gap="2">
        <styled.span textStyle="microLabel" color="muted.foreground">
          Taxes et contributions
        </styled.span>
        {draft.taxes.map((tax, index) => (
          <styled.div
            key={index}
            display="grid"
            gap="2"
            gridTemplateColumns="minmax(0, 2fr) minmax(0, 1.2fr) minmax(0, 1fr) auto"
            alignItems="center"
          >
            <Input
              aria-label="Libellé"
              value={tax.label}
              onChange={event => setTax(index, { label: event.target.value })}
            />
            <select
              aria-label="Type"
              className={select}
              value={tax.kind}
              onChange={event => setTax(index, { kind: event.target.value as TaxDraft['kind'] })}
            >
              <option value="per_kwh">€ par kWh</option>
              <option value="per_month">€ par mois</option>
              <option value="percent">% du total</option>
            </select>
            <Input
              aria-label="Valeur"
              inputMode="decimal"
              value={tax.value}
              aria-invalid={errors[`taxes.${index}`] ? true : undefined}
              onChange={event => setTax(index, { value: event.target.value })}
            />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() =>
                setDraft(current => ({
                  ...current,
                  taxes: current.taxes.filter((_, i) => i !== index),
                }))
              }
            >
              Retirer
            </Button>
          </styled.div>
        ))}
        <div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              set('taxes', [...draft.taxes, { label: '', kind: 'per_kwh', value: '' }])
            }
          >
            Ajouter une ligne
          </Button>
        </div>
      </styled.div>
      <styled.div mt="5" display="flex" gap="2" alignItems="center" flexWrap="wrap">
        <Button type="submit" size="sm" disabled={mutation.isPending}>
          {mutation.isPending ? 'Enregistrement' : 'Enregistrer la version'}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onDone}>
          Annuler
        </Button>
        {mutation.isError ? (
          <span className={errorText}>Enregistrement impossible, réessayez</span>
        ) : null}
      </styled.div>
    </form>
  )
}

export function TariffPanel({
  versions,
  isOwner,
  today,
}: {
  versions: readonly TariffVersion[]
  isOwner: boolean
  today: string
}) {
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState(false)
  const retire = useMutation({
    mutationFn: deleteHomeTariff,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: homeQueryKeys.all }),
  })
  const fictional = versions.some(version => version.fictional)

  return (
    <Panel
      title="Tarifs"
      description={
        fictional ? 'Tarifs fictifs de démonstration' : 'Versions utilisées pour l’estimation'
      }
      actions={
        isOwner && !editing ? (
          <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
            Nouvelle version
          </Button>
        ) : null
      }
    >
      {versions.length === 0 ? (
        <styled.p fontSize="sm" color="muted.foreground">
          Aucun tarif. Le coût reste non estimé.
        </styled.p>
      ) : (
        <styled.div overflowX="auto">
          <table className={table}>
            <thead>
              <tr>
                <th scope="col">Version</th>
                <th scope="col">Période</th>
                <th scope="col">Prix</th>
                <th scope="col">Abonnement</th>
                {isOwner ? (
                  <th scope="col">
                    <span className={css({ srOnly: true })}>Actions</span>
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {versions.map(version => (
                <tr key={version.id}>
                  <td>
                    {version.label}
                    <styled.span display="block" fontSize="xs" color="muted.foreground">
                      {version.subscribedPowerKva} kVA, {version.taxes.length} ligne(s) de taxe
                    </styled.span>
                  </td>
                  <td className={numeric}>
                    {formatDayShort(version.effectiveFrom)}
                    {version.effectiveTo
                      ? ` au ${formatDayShort(version.effectiveTo)}`
                      : ', en cours'}
                  </td>
                  <td className={numeric}>{priceSummary(version)}</td>
                  <td className={numeric}>
                    {formatEuros(version.subscriptionMicroEurPerMonth)}/mois
                  </td>
                  {isOwner ? (
                    <td>
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={retire.isPending}
                        onClick={() => retire.mutate(version.id)}
                      >
                        Retirer
                      </Button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </styled.div>
      )}
      {isOwner && editing ? <TariffForm today={today} onDone={() => setEditing(false)} /> : null}
    </Panel>
  )
}
