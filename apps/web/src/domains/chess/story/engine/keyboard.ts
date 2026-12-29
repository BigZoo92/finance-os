/** Elements that already give a meaning to the arrow keys. */
const ARROW_OWNERS = 'input, textarea, select, dialog, [role=dialog], [role=menu], [data-arrows]'

/** Arrow keys act on the scene, unless a control or the replay drawer has the focus. */
export const listenToArrows = (onArrow: (direction: 1 | -1) => void) => {
  const onKeyDown = (event: KeyboardEvent) => {
    const direction = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    const hasModifier = event.altKey || event.ctrlKey || event.metaKey
    const isOwned = event.target instanceof Element && event.target.closest(ARROW_OWNERS) !== null
    if (direction !== 0 && !hasModifier && !isOwned && !event.defaultPrevented) onArrow(direction)
  }
  window.addEventListener('keydown', onKeyDown)
  return () => window.removeEventListener('keydown', onKeyDown)
}
