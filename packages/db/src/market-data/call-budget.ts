import { sql } from 'drizzle-orm'
import type { LedgerDb } from '../ledger/repository'

/**
 * Hard daily call budget of a metered provider, shared by every caller
 * through `provider_call_budget`. `reserve` is one conditional upsert: it
 * either books all the calls asked for, within the budget, or books nothing.
 * Callers reserve BEFORE sending, never retry a refused reservation, and a
 * reserved call that then fails stays spent (the provider bills it).
 */

/** UTC day the provider counts on (EODHD resets its counter at midnight UTC). */
export const utcDay = (now: Date) => now.toISOString().slice(0, 10)

export type CallBudget = {
  /** Books `calls` calls of today's budget; false (and nothing booked) when they would exceed it. */
  reserve: (calls: number) => Promise<boolean>
  /** Calls already booked today. */
  used: () => Promise<number>
  readonly limit: number
}

export const createProviderCallBudget = (
  db: LedgerDb,
  input: { provider: string; dailyLimit: number; now?: () => Date }
): CallBudget => {
  const today = () => utcDay(input.now?.() ?? new Date())
  const limit = Math.max(0, Math.floor(input.dailyLimit))
  return {
    limit,
    reserve: async calls => {
      if (!(calls > 0) || calls > limit) return false
      const rows = await db.execute<{ calls: number }>(sql`
        insert into provider_call_budget (provider, day, calls, updated_at)
        values (${input.provider}, ${today()}, ${calls}, now())
        on conflict (provider, day) do update
          set calls = provider_call_budget.calls + excluded.calls, updated_at = now()
          where provider_call_budget.calls + excluded.calls <= ${limit}
        returning calls
      `)
      return [...rows].length > 0
    },
    used: async () => {
      const rows = await db.execute<{ calls: number }>(sql`
        select calls from provider_call_budget
        where provider = ${input.provider} and day = ${today()}
      `)
      return Number([...rows][0]?.calls ?? 0)
    },
  }
}
