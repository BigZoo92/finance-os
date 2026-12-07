/**
 * GainRange — the expected gain over doing nothing with its plausible range, never a lone
 * point: "+55 €, de +15 € à +95 €". Rule-only advice was not simulated and says so instead of
 * showing a number it does not have.
 */
import type { RecommendationViewDto } from '@finance-os/api-contract/intelligence'
import { styled } from '@finance-os/styled-system/jsx'
import { Amount } from '@finance-os/ui/components'
import { adviceKindOf, gainRange } from '@/features/intelligence/advice'

export function GainRange({
  recommendation,
  compact = false,
}: {
  recommendation: RecommendationViewDto
  compact?: boolean
}) {
  const range = gainRange(recommendation)
  if (adviceKindOf(recommendation) === 'abstention')
    return (
      <styled.span textStyle="xs" color="muted.foreground">
        Aucun gain visé : rien n’est fait
      </styled.span>
    )
  if (!range) {
    // Episodes before the robust rule, or rules the meta engine did not compare.
    const { deltaCeNetEur, deltaCeSeEur } = recommendation.expectedImpact
    if (deltaCeNetEur === 0 && deltaCeSeEur === 0)
      return (
        <styled.span textStyle="xs" color="muted.foreground">
          {adviceKindOf(recommendation) === 'household'
            ? 'Non chiffré : règle du foyer'
            : 'Non chiffré'}
        </styled.span>
      )
    return (
      <styled.span display="inline-flex" flexWrap="wrap" alignItems="baseline" columnGap="1.5">
        <Amount value={deltaCeNetEur} decimals={0} signed />
        {deltaCeSeEur > 0 ? (
          <styled.span color="muted.foreground">
            ± <Amount value={deltaCeSeEur} decimals={0} /> de simulation
          </styled.span>
        ) : null}
        <styled.span textStyle="xs" color="muted.foreground">
          incertitude des paramètres non chiffrée
        </styled.span>
      </styled.span>
    )
  }
  return (
    <styled.span
      display="inline-flex"
      flexWrap="wrap"
      alignItems="baseline"
      columnGap="1.5"
      textStyle={compact ? 'xs' : 'sm'}
    >
      {compact ? (
        <styled.span color="muted.foreground">Gain attendu de l’option</styled.span>
      ) : null}
      <Amount value={range.expectedEur} decimals={0} signed fontWeight="medium" />
      {range.lowerEur === range.upperEur ? null : (
        <styled.span color="muted.foreground">
          de <Amount value={range.lowerEur} decimals={0} signed /> à{' '}
          <Amount value={range.upperEur} decimals={0} signed />
        </styled.span>
      )}
    </styled.span>
  )
}
