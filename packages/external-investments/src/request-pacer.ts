import { setTimeout as delay } from 'node:timers/promises'

/** Waits `ms` milliseconds; rejects with an `AbortError` as soon as `signal` aborts. */
export type Sleep = (ms: number, signal?: AbortSignal) => Promise<void>

export const abortableSleep: Sleep = (ms, signal) => delay(ms, undefined, signal ? { signal } : {})

/**
 * Proactive spacing for documented provider rate limits: calls sharing a key
 * start at least `intervalMs` apart, slots being reserved before waiting so
 * concurrent callers stay spaced too. This keeps long history exports under
 * the published limits instead of relying on 429 responses; retrying a failed
 * request stays the job of the provider operation policy.
 */
export const createRequestPacer = ({
  now = () => Date.now(),
  sleep = abortableSleep,
}: {
  now?: () => number
  sleep?: Sleep
} = {}) => {
  const nextStartAt = new Map<string, number>()

  return async (key: string, intervalMs: number, signal?: AbortSignal) => {
    const current = now()
    const startAt = Math.max(current, nextStartAt.get(key) ?? current)
    nextStartAt.set(key, startAt + intervalMs)
    if (startAt > current) {
      await sleep(startAt - current, signal)
    }
  }
}

export type RequestPacer = ReturnType<typeof createRequestPacer>

export const isAbortError = (error: unknown) =>
  error instanceof Error && error.name === 'AbortError'
