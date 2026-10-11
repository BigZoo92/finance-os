/**
 * UnavailableState — a panel whose data could not be loaded.
 *
 * The canonical negative `Status` with the retry action already used on Radar and Social
 * Intelligence. It replaces the panel content instead of showing placeholder figures:
 * unavailable is never rendered as zero, empty or demo data.
 */
import { styled } from '@finance-os/styled-system/jsx'
import { Button, Status } from '@finance-os/ui/components'

export function UnavailableState({
  label,
  onRetry,
  className,
}: {
  label: string
  onRetry?: () => void
  className?: string
}) {
  return (
    <styled.div display="flex" flexWrap="wrap" alignItems="center" gap="4" className={className}>
      <Status tone="negative" label={label} />
      {onRetry ? (
        <Button type="button" variant="outline" onClick={onRetry}>
          Réessayer
        </Button>
      ) : null}
    </styled.div>
  )
}
