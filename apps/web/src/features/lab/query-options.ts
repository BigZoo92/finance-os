import { queryOptions } from '@tanstack/react-query'
import type { AuthMode } from '@/features/auth-types'
import { fetchDashboardTransactions } from '@/features/dashboard-api'
import { buildDemoFlowTransactions } from './demo-flows'
import { type DailyFlow, type FlowTransaction, toDailyFlows } from './recurrence-spiral'

const PAGE_LIMIT = 100
// 90 days of a personal account stay far below this; the cap bounds a pathological history.
const MAX_PAGES = 20

/** Admin: every transaction of the last 90 days, paged through the read-only dashboard API. */
const fetchNinetyDayTransactions = async (): Promise<FlowTransaction[]> => {
  const transactions: FlowTransaction[] = []
  let cursor: string | undefined
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const response = await fetchDashboardTransactions({
      range: '90d',
      limit: PAGE_LIMIT,
      ...(cursor ? { cursor } : {}),
    })
    for (const item of response.items) {
      transactions.push({ bookingDate: item.bookingDate, amount: item.amount })
    }
    if (!response.nextCursor) break
    cursor = response.nextCursor
  }
  return transactions
}

export const recurrenceFlowsQueryOptions = ({ mode }: { mode: AuthMode | undefined }) =>
  queryOptions<DailyFlow[]>({
    queryKey: ['lab', 'recurrence-flows', mode],
    queryFn: async () =>
      toDailyFlows(
        mode === 'demo' ? buildDemoFlowTransactions() : await fetchNinetyDayTransactions()
      ),
    enabled: mode !== undefined,
    staleTime: mode === 'demo' ? Number.POSITIVE_INFINITY : 60_000,
  })
