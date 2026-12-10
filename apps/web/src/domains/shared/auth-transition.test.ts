import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { afterEach, describe, expect, it } from 'vitest'
import { authQueryKeys } from '@/features/auth-query-options'
import { clearPrivateQueriesAfterLogout } from './auth-transition'

const clients: QueryClient[] = []
const createClient = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  clients.push(client)
  return client
}

afterEach(() => {
  for (const client of clients.splice(0)) client.clear()
})

describe('clearPrivateQueriesAfterLogout', () => {
  it('drops owner data from every domain and keeps the refreshed session', async () => {
    const client = createClient()
    let authCalls = 0
    client.setQueryDefaults(authQueryKeys.me(), {
      queryFn: async () => {
        authCalls += 1
        return { mode: 'demo', user: null }
      },
    })
    client.setQueryData(authQueryKeys.me(), { mode: 'admin', user: { displayName: 'Owner' } })
    client.setQueryData(['dashboard', 'summary', 'admin'], { balance: 1234 })
    client.setQueryData(['home', 'consumption', 'owner'], { kwh: 12 })
    client.setQueryData(['chess', 'journal'], ['private note'])

    await clearPrivateQueriesAfterLogout(client)

    expect(authCalls).toBe(1)
    expect(client.getQueryData(authQueryKeys.me())).toEqual({ mode: 'demo', user: null })
    expect(client.getQueryData(['dashboard', 'summary', 'admin'])).toBeUndefined()
    expect(client.getQueryData(['home', 'consumption', 'owner'])).toBeUndefined()
    expect(client.getQueryData(['chess', 'journal'])).toBeUndefined()
  })

  it('resets a mounted query so the view never keeps owner data', async () => {
    const client = createClient()
    client.setQueryDefaults(authQueryKeys.me(), {
      queryFn: async () => ({ mode: 'demo', user: null }),
    })
    let fetches = 0
    const observer = new QueryObserver(client, {
      queryKey: ['goals', 'list'],
      queryFn: async () => {
        fetches += 1
        return ['demo goal']
      },
      staleTime: Number.POSITIVE_INFINITY,
    })
    client.setQueryData(['goals', 'list'], ['owner goal'])
    const unsubscribe = observer.subscribe(() => {})

    await clearPrivateQueriesAfterLogout(client)

    expect(fetches).toBe(1)
    expect(client.getQueryData(['goals', 'list'])).toEqual(['demo goal'])
    unsubscribe()
  })
})
