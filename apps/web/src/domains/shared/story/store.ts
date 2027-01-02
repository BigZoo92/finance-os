import { useSyncExternalStore } from 'react'

/**
 * Smallest bridge between a story engine (one write per real change, inside a frame) and the
 * React panels around it. Values are compared with `Object.is`, field by field.
 */
export const createStoryStore = <T extends object>(initial: T) => {
  let state = initial
  const listeners = new Set<() => void>()
  return {
    get: () => state,
    set(patch: Partial<T>) {
      const keys = Object.keys(patch) as (keyof T)[]
      if (keys.every(key => Object.is(state[key], patch[key]))) return
      state = { ...state, ...patch }
      for (const listener of listeners) listener()
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
export type StoryStore<T extends object> = ReturnType<typeof createStoryStore<T>>

/** Reads one value of the store; the selector must return a primitive or a stable reference. */
export const useStoryStore = <T extends object, V>(
  store: StoryStore<T>,
  select: (state: T) => V
): V => {
  const read = () => select(store.get())
  return useSyncExternalStore(store.subscribe, read, read)
}
