import type { Page } from '@playwright/test'
import type { HomeEnergyOverview, HomeTariffList } from '../../packages/home/src/contracts'
import { buildDemoHomeDataset, DEMO_INTEGRATION } from '../../packages/home/src/demo'
import { buildHomeEnergyOverview } from '../../packages/home/src/overview'

/**
 * Owner Maison with a short real history: the last `days` days of the deterministic demo
 * series, served as private data with a healthy integration. The harness API has no database,
 * so the browser requests of `/api/home/*` are answered here (client navigation only: SSR
 * reads the API directly).
 */
export const buildShortOwnerOverview = (
  days = 42,
  state: HomeEnergyOverview['integration']['state'] = 'healthy'
): { overview: HomeEnergyOverview; tariffs: HomeTariffList } => {
  const dataset = buildDemoHomeDataset()
  const daily = dataset.daily.slice(-days)
  const first = daily[0]?.day ?? '2026-01-01'
  const tariffs = dataset.tariffs.map(tariff => ({ ...tariff, fictional: false }))
  const overview = buildHomeEnergyOverview({
    nowMs: dataset.nowMs,
    provenance: 'private',
    integration: {
      ...DEMO_INTEGRATION,
      state,
      ...(state === 'broken' ? { lastErrorCode: 'SchemaChanged' } : {}),
      manualRefresh: { allowed: true, reason: null, nextAllowedAt: null },
    },
    daily,
    intervals: dataset.intervals.filter(interval => interval.day >= first),
    tariffs,
  })
  return { overview, tariffs: { provenance: 'private', versions: tariffs } }
}

export const routeShortOwnerMaison = async (
  page: Page,
  options: { days?: number; state?: HomeEnergyOverview['integration']['state'] } = {}
) => {
  const { overview, tariffs } = buildShortOwnerOverview(options.days, options.state)
  await page.route('**/api/home/energy/overview**', route =>
    route.fulfill({ json: overview, headers: { 'cache-control': 'no-store' } })
  )
  await page.route('**/api/home/tariffs', route =>
    route.fulfill({ json: tariffs, headers: { 'cache-control': 'no-store' } })
  )
}
