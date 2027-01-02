import { expect, type Page, type Response } from '@playwright/test'

/** Shared helpers of the BigZoo-OS QA specs (visitor, owner, isolation, visual). */

export const APP_ERRORS = /Internal Server Error|Application Error|Cannot GET|Unhandled/i

export const FINANCE_ROUTES = ['/finance', '/depenses', '/patrimoine', '/investissements'] as const
export const DEMO_ROUTES = [...FINANCE_ROUTES, '/maison'] as const

/**
 * Values that must never reach a browser: harness secrets from playwright.config.ts, provider
 * key names and private identifiers. Any match in HTML, hydration payload or JSON is a leak.
 */
export const LEAK_PATTERNS: readonly RegExp[] = [
  /e2e-powens-client-secret/,
  /0123456789abcdef0123456789abcdef/,
  /test-session-secret/,
  /pbkdf2\$/,
  /postgres:\/\//,
  /redis:\/\/127/,
  /RIOT_API_KEY|RGAPI-/,
  /CHESS_ENGINE_PATH|ENEDIS_CONSO_API_TOKEN|HOME_ENEDIS_TOKEN/,
  /AUTH_ADMIN_PASSWORD_HASH|AUTH_SESSION_SECRET|APP_ENCRYPTION_KEY|PRIVATE_ACCESS_TOKEN/,
  /"puuid"/,
]

export const expectNoLeak = (label: string, text: string) => {
  for (const pattern of LEAK_PATTERNS) {
    expect(pattern.test(text), `${label} must not contain ${pattern}`).toBe(false)
  }
}

export interface NetworkLog {
  readonly requests: string[]
  readonly apiResponses: Array<{ url: string; status: number; body: string }>
  readonly consoleErrors: string[]
  /** Hosts other than the web origin. */
  thirdPartyHosts(origin: string): string[]
  settle(): Promise<void>
}

/** Records every request, every `/api/*` JSON response body and console errors of a page. */
export const recordNetwork = (page: Page): NetworkLog => {
  const requests: string[] = []
  const apiResponses: NetworkLog['apiResponses'] = []
  const consoleErrors: string[] = []
  const pending: Promise<void>[] = []
  page.on('request', request => requests.push(request.url()))
  page.on('console', message => {
    if (message.type() === 'error') consoleErrors.push(message.text())
  })
  page.on('pageerror', error => consoleErrors.push(`pageerror: ${error.message}`))
  page.on('response', (response: Response) => {
    const url = new URL(response.url())
    if (!url.pathname.startsWith('/api/')) return
    if (!(response.headers()['content-type'] ?? '').includes('json')) return
    pending.push(
      response
        .text()
        .then(body => {
          apiResponses.push({ url: url.pathname + url.search, status: response.status(), body })
        })
        .catch(() => undefined)
    )
  })
  return {
    requests,
    apiResponses,
    consoleErrors,
    thirdPartyHosts: origin =>
      [...new Set(requests.map(item => new URL(item)))]
        .filter(url => url.protocol.startsWith('http') && url.origin !== origin)
        .map(url => url.host),
    settle: async () => {
      await Promise.all(pending)
    },
  }
}

export const expectHealthyPage = async (page: Page) => {
  await expect(page.locator('#main-content')).toBeVisible()
  await expect(page.locator('body')).not.toContainText(APP_ERRORS)
}

export const expectDemoBadge = async (page: Page) => {
  const badge = page.locator('[data-demo-badge]:visible')
  await expect(badge).toHaveCount(1)
  await expect(badge).toContainText('Mode démo')
  await expect(badge).toContainText('Données fictives')
}

export const horizontalOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
