import { afterEach, describe, expect, it } from 'bun:test'
import { createLiveMarketDataRefreshService } from './fetch-live-market-data'

const originalFetch = globalThis.fetch

const countingFetch = () => {
  const urls: string[] = []
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input)
    urls.push(url)
    return new Response(JSON.stringify([{ date: '2026-12-03', close: 100 }]), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }) as typeof fetch
  return urls
}

const service = (budget: { reserve: (calls: number) => Promise<boolean> }) =>
  createLiveMarketDataRefreshService({
    marketDataEodhdEnabled: true,
    marketDataTwelveDataEnabled: false,
    marketDataFredEnabled: false,
    marketDataUsFreshOverlayEnabled: false,
    eodhdApiKey: 'test-key',
    twelveDataApiKey: undefined,
    fredApiKey: undefined,
    eodhdCallBudget: budget,
  })

/** A ledger holding `left` calls. */
const ledger = (left: number) => {
  let remaining = left
  return {
    reserve: async (calls: number) => {
      if (calls > remaining) return false
      remaining -= calls
      return true
    },
  }
}

describe('live market refresh: shared EODHD daily budget', () => {
  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it('sends no EODHD call once the budget is spent and says so', async () => {
    const urls = countingFetch()
    const summary = await service(ledger(0)).run({
      watchlistIds: ['cw8-pa', 'meud-pa', 'spy-us'],
      fredSeriesIds: [],
      requestId: 'req-budget-0',
    })
    expect(urls.filter(url => url.includes('eodhd.com'))).toHaveLength(0)
    const eodhd = summary.providerResults.find(result => result.provider === 'eodhd')
    expect(eodhd?.status).toBe('skipped')
    expect(eodhd?.errorCode).toBe('DAILY_CALL_BUDGET_EXHAUSTED')
  })

  it('books one call per instrument and stops at the cap', async () => {
    const urls = countingFetch()
    const summary = await service(ledger(2)).run({
      watchlistIds: ['cw8-pa', 'meud-pa', 'spy-us'],
      fredSeriesIds: [],
      requestId: 'req-budget-2',
    })
    expect(urls.filter(url => url.includes('eodhd.com'))).toHaveLength(2)
    const eodhd = summary.providerResults.find(result => result.provider === 'eodhd')
    expect(eodhd?.errorCode).toBe('DAILY_CALL_BUDGET_EXHAUSTED')
  })
})
