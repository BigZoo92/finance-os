/**
 * Shared pieces of the decision settings panels: labelled fields with their effect hint and
 * error, the setting rows of the read view, and the notice that offers the next decision cycle.
 */
import { css } from '@finance-os/styled-system/css'
import { styled } from '@finance-os/styled-system/jsx'
import { Button, Input, Status, type StatusTone } from '@finance-os/ui/components'
import { RefreshPixelIcon } from '@finance-os/ui/icons/pixel'
import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { detailLabel } from './decision-styles'

export const fieldHint = css({ textStyle: 'xs', lineHeight: 'relaxed', color: 'muted.foreground' })

const fieldError = css({ textStyle: 'xs', lineHeight: 'relaxed', color: 'negative' })

export const fieldGrid = css({
  display: 'grid',
  gap: '4',
  sm: { gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' },
})

export const inputSuffix = css({
  pointerEvents: 'none',
  position: 'absolute',
  insetY: '0',
  right: '3',
  display: 'flex',
  alignItems: 'center',
  textStyle: 'xs',
  color: 'muted.foreground',
})

export const settingsTextarea = css({
  w: 'full',
  minH: '20',
  resize: 'vertical',
  rounded: 'control',
  borderWidth: '1px',
  borderColor: 'input',
  bg: 'transparent',
  px: '3',
  py: '2',
  textStyle: 'sm',
  color: 'foreground',
  outlineStyle: 'none',
  transitionProperty: 'colors',
  transitionDuration: 'fast',
  transitionTimingFunction: 'outQuart',
  _placeholder: { color: 'muted.foreground' },
  _focusVisible: { boxShadow: '0 0 0 2px color-mix(in srgb, {colors.ring} 70%, transparent)' },
  '&[aria-invalid=true]': { borderColor: 'destructive' },
  _motionReduce: { transitionProperty: 'none' },
})

/** A form for a new version: a framed working surface under the read view. */
export const versionForm = css({
  mt: '5',
  rounded: 'surface',
  borderWidth: '1px',
  borderColor: 'border/70',
  bg: 'surface.1',
  px: '4',
  py: '5',
  spaceY: '5',
  md: { px: '5' },
})

/**
 * `aria-*` wiring of a control to its hint and error. `errorId` points at an error shared by a
 * group of controls (the core targets) instead of the control's own.
 */
export const describedBy = (
  id: string,
  { hint, error, errorId }: { hint?: boolean; error?: string; errorId?: string }
) => {
  const ids = [error ? (errorId ?? `${id}-error`) : null, hint ? `${id}-hint` : null].filter(
    Boolean
  )
  return {
    'aria-invalid': error ? true : undefined,
    'aria-describedby': ids.length > 0 ? ids.join(' ') : undefined,
  }
}

function FieldMessages({ id, hint, error }: { id: string; hint?: ReactNode; error?: string }) {
  return (
    <>
      {error ? (
        <p id={`${id}-error`} className={fieldError}>
          {error}
        </p>
      ) : null}
      {hint ? (
        <p id={`${id}-hint`} className={fieldHint}>
          {hint}
        </p>
      ) : null}
    </>
  )
}

/** A text control with its label (`htmlFor`), its effect hint and its error. */
export function FormField({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string
  label: string
  hint?: ReactNode
  error?: string | undefined
  children: ReactNode
}) {
  return (
    <styled.div display="flex" flexDirection="column" gap="1.5" minW="0">
      <styled.label htmlFor={id} textStyle="xs" color="muted.foreground">
        {label}
      </styled.label>
      {children}
      <FieldMessages id={id} hint={hint} {...(error ? { error } : {})} />
    </styled.div>
  )
}

/** A decimal field with its unit; French and dotted decimals are both read. */
export function NumberInput({
  id,
  value,
  onChange,
  suffix,
  error,
  errorId,
  hint,
  'aria-label': ariaLabel,
}: {
  id: string
  value: string
  onChange: (value: string) => void
  suffix: string
  error: string | undefined
  errorId?: string
  hint: boolean
  'aria-label'?: string
}) {
  return (
    <styled.div position="relative" minW="0">
      <Input
        id={id}
        inputMode="decimal"
        autoComplete="off"
        value={value}
        onChange={event => onChange(event.target.value)}
        pr="12"
        {...(ariaLabel ? { 'aria-label': ariaLabel } : {})}
        {...describedBy(id, {
          hint,
          ...(error ? { error } : {}),
          ...(errorId ? { errorId } : {}),
        })}
      />
      <span className={inputSuffix} aria-hidden="true">
        {suffix}
      </span>
    </styled.div>
  )
}

/** A segmented choice: the group is labelled by `${id}-label`. */
export function ChoiceField({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string
  label: string
  hint?: ReactNode
  error?: string | undefined
  children: ReactNode
}) {
  return (
    <styled.div display="flex" flexDirection="column" gap="1.5" minW="0">
      <styled.p id={`${id}-label`} textStyle="xs" color="muted.foreground">
        {label}
      </styled.p>
      {children}
      <FieldMessages id={id} hint={hint} {...(error ? { error } : {})} />
    </styled.div>
  )
}

const settingRow = css({
  display: 'grid',
  gap: '1',
  py: '3',
  md: {
    gridTemplateColumns: '13rem minmax(0, 11rem) minmax(0, 1fr)',
    alignItems: 'baseline',
    gap: '4',
  },
})

/** One declared value of the read view: label, value, and what it changes in the decision. */
export function SettingRow({
  label,
  value,
  effect,
}: {
  label: string
  value: ReactNode
  effect?: string
}) {
  return (
    <div className={settingRow}>
      <styled.dt textStyle="sm" color="muted.foreground">
        {label}
      </styled.dt>
      <styled.dd textStyle="sm" fontWeight="medium" color="foreground">
        {value}
      </styled.dd>
      {effect ? (
        <styled.dd textStyle="xs" lineHeight="relaxed" color="muted.foreground">
          {effect}
        </styled.dd>
      ) : null}
    </div>
  )
}

export function SettingsGroupLabel({ children }: { children: ReactNode }) {
  return (
    <styled.p mt="5" className={detailLabel}>
      {children}
    </styled.p>
  )
}

export type NextCycleState = {
  savedLabel: string
  onRunCycle: () => void
  isPending: boolean
  result: { tone: StatusTone; label: string } | null
  errorMessage: string | null
}

/**
 * Shown where a setting was just saved: the change applies from the next decision cycle, which
 * the owner can run now. The existing decision episodes stay as they were recorded.
 */
export function NextCycleNotice({ state }: { state: NextCycleState }) {
  return (
    <styled.div
      mt="4"
      borderLeftWidth="2px"
      borderColor="primary"
      pl="3"
      py="1"
      spaceY="3"
      aria-live="polite"
    >
      <Status
        tone="positive"
        label={`${state.savedLabel}. Elle s’applique à partir du prochain cycle de décision.`}
      />
      <styled.div display="flex" flexWrap="wrap" alignItems="center" gap="2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          minH="11"
          sm={{ minH: '8' }}
          onClick={state.onRunCycle}
          disabled={state.isPending}
        >
          <RefreshPixelIcon size={13} aria-hidden="true" />
          {state.isPending ? 'Cycle en cours' : 'Lancer un cycle'}
        </Button>
        {state.result ? (
          <Button asChild size="sm" variant="ghost" minH="11" sm={{ minH: '8' }}>
            <Link to="/investissements">Voir la décision</Link>
          </Button>
        ) : null}
      </styled.div>
      {state.result ? (
        <styled.output display="block">
          <Status tone={state.result.tone} label={state.result.label} />
        </styled.output>
      ) : null}
      {state.errorMessage ? (
        <styled.p textStyle="xs" color="negative" role="alert">
          Cycle de décision impossible. {state.errorMessage}
        </styled.p>
      ) : null}
    </styled.div>
  )
}

export function FormActions({
  submitLabel,
  pending,
  onCancel,
}: {
  submitLabel: string
  pending: boolean
  onCancel: () => void
}) {
  return (
    <styled.div display="flex" flexWrap="wrap" gap="2">
      <Button type="submit" size="sm" minH="11" sm={{ minH: '8' }} disabled={pending}>
        {pending ? 'Enregistrement' : submitLabel}
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        minH="11"
        sm={{ minH: '8' }}
        disabled={pending}
        onClick={onCancel}
      >
        Annuler
      </Button>
    </styled.div>
  )
}

/** A form-level alert: invalid fields, or the API refusal. */
export function FormAlert({ children }: { children: ReactNode }) {
  return (
    <styled.p textStyle="xs" color="negative" role="alert">
      {children}
    </styled.p>
  )
}
