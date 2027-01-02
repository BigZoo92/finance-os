import { css } from '@finance-os/styled-system/css'
import { Button } from '@finance-os/ui/components'

/** Full-bleed state of a story whose figures are loading or could not be read. */
const root = css({
  display: 'grid',
  placeContent: 'center',
  justifyItems: 'center',
  gap: '4',
  minH: '100svh',
  px: '4',
  textAlign: 'center',
  color: 'muted.foreground',
})

export function StoryStatus({
  isError,
  onRetry,
}: {
  readonly isError: boolean
  readonly onRetry: () => void
}) {
  if (!isError) {
    return (
      <div className={root} role="status">
        Tes parties arrivent
      </div>
    )
  }
  return (
    <div className={root} role="alert">
      <p>Tes parties ne répondent pas pour l’instant.</p>
      <Button variant="outline" onClick={onRetry}>
        Réessayer
      </Button>
    </div>
  )
}
