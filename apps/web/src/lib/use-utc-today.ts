import { useSyncExternalStore } from 'react'

const subscribe = () => () => {}

const utcToday = () => new Date().toISOString().slice(0, 10)

/**
 * The UTC calendar day (`YYYY-MM-DD`) once the client has taken over, `null` during SSR and the
 * hydration pass: a control that depends on today's date never makes the two renders disagree.
 */
export const useUtcToday = (): string | null =>
  useSyncExternalStore(subscribe, utcToday, () => null)
