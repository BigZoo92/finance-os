import { expect, type Page, test } from '@playwright/test'

// The production web server sends a nonce-based content security policy
// (apps/web/src/lib/security-headers.ts). These checks fail on any script,
// style, font, image or connection the policy blocks, on any inline script
// that misses the nonce, and on a page that no longer hydrates.

const ROUTES = [
  '/',
  '/finance',
  '/depenses',
  '/patrimoine',
  '/investissements',
  '/investissements/flash',
  '/investissements/rapport',
  '/investissements/performance',
  '/investissements/simulation',
  '/investissements/reglages',
  '/investissements/graphe',
  '/objectifs',
  '/ia',
  '/ia/chat',
  '/ia/memoire',
  '/ia/laboratoire',
  '/ia/trading-lab',
  '/radar',
  '/social-intelligence',
  '/orchestration',
  '/couts',
  '/integrations',
  '/sante',
  '/login',
] as const

type Violation = { directive: string; blocked: string; source: string }

/** Records CSP violations from the first byte of every document of the page. */
const watchCsp = async (page: Page) => {
  const consoleViolations: string[] = []
  const pageErrors: string[] = []
  page.on('console', message => {
    if (
      /Content Security Policy|Refused to (execute|load|apply|evaluate|connect)/i.test(
        message.text()
      )
    ) {
      consoleViolations.push(message.text())
    }
  })
  page.on('pageerror', error => pageErrors.push(error.message))
  await page.addInitScript(() => {
    const store = window as unknown as { __cspViolations?: Violation[] }
    store.__cspViolations = []
    document.addEventListener('securitypolicyviolation', event => {
      store.__cspViolations?.push({
        directive: event.effectiveDirective,
        blocked: event.blockedURI,
        source: `${event.sourceFile}:${event.lineNumber}`,
      })
    })
  })
  return {
    consoleViolations,
    pageErrors,
    reported: () =>
      page.evaluate(
        () => (window as unknown as { __cspViolations?: Violation[] }).__cspViolations ?? []
      ),
  }
}

test.describe('Content security policy', () => {
  test('HTML carries a per-response nonce policy and every script holds the nonce', async ({
    request,
  }) => {
    const [first, second] = await Promise.all([request.get('/'), request.get('/')])
    const policy = first.headers()['content-security-policy'] ?? ''
    const nonce = /'nonce-([A-Za-z0-9+/=]+)'/.exec(policy)?.[1]
    expect(nonce).toBeTruthy()
    expect(policy).toContain(`script-src 'nonce-${nonce}' 'strict-dynamic'`)
    for (const directive of [
      "default-src 'self'",
      "object-src 'none'",
      "base-uri 'none'",
      "frame-ancestors 'none'",
      "form-action 'self'",
      "connect-src 'self'",
    ]) {
      expect(policy).toContain(directive)
    }
    expect(policy).not.toContain("'unsafe-eval'")
    expect(policy).not.toMatch(/script-src[^;]*'unsafe-inline'/)
    // A nonce is never reused across responses.
    expect(second.headers()['content-security-policy']).not.toContain(`'nonce-${nonce}'`)

    const html = await first.text()
    expect(html).toContain(`<meta property="csp-nonce" content="${nonce}"`)
    const scripts = html.match(/<script\b[^>]*>/g) ?? []
    expect(scripts.length).toBeGreaterThan(2)
    for (const tag of scripts) {
      if (/type="application\/(ld\+)?json"/.test(tag)) continue
      expect(tag).toContain(`nonce="${nonce}"`)
    }
  })

  test('every canonical page loads, runs its inline scripts and hydrates without a violation', async ({
    page,
  }) => {
    test.setTimeout(240_000)
    const csp = await watchCsp(page)
    for (const route of ROUTES) {
      await page.goto(route, { waitUntil: 'networkidle' })
      await expect(page.locator('#main-content')).toBeVisible()
      // The two nonce-bearing inline scripts of __root.tsx ran.
      expect(
        await page.evaluate(() => ({
          theme: document.documentElement.style.colorScheme,
          runtimeEnv: typeof window.__FINANCE_OS_PUBLIC_RUNTIME_ENV__,
        }))
      ).toEqual({ theme: expect.stringMatching(/^(dark|light)$/), runtimeEnv: 'object' })
      expect([route, await csp.reported()]).toEqual([route, []])
    }
    expect(csp.consoleViolations).toEqual([])
    expect(csp.pageErrors).toEqual([])
  })

  test('the hydrated shell navigates on the client', async ({ page }) => {
    const csp = await watchCsp(page)
    await page.goto('/finance', { waitUntil: 'networkidle' })
    await page.evaluate(() => {
      ;(window as unknown as { __sameDocument?: boolean }).__sameDocument = true
    })
    await page
      .getByRole('navigation', { name: 'Navigation principale' })
      .getByRole('link', { name: 'Radar' })
      .click()
    await expect(page).toHaveURL(/\/radar$/)
    await expect(page.locator('#main-content')).toBeVisible()
    // Still the same document: the router handled the click, so React hydrated.
    expect(
      await page.evaluate(() => (window as unknown as { __sameDocument?: boolean }).__sameDocument)
    ).toBe(true)
    expect(await csp.reported()).toEqual([])
    expect(csp.consoleViolations).toEqual([])
  })
})
