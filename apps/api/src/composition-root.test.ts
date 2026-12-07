import { describe, expect, it } from 'bun:test'
import { readFile } from 'node:fs/promises'

/**
 * `src/index.ts` cannot be imported by a test (it connects Redis and listens),
 * so the composition rules it must keep are pinned on its source. Elysia
 * applies a local hook only to the routes registered after it: with the error
 * handler placed after the routes, a route error came back as a text/plain 500
 * carrying the raw message (SQL included), without the normalized envelope,
 * the security headers or the structured log (verified on the built image).
 */
const source = await readFile(new URL('./index.ts', import.meta.url), 'utf8')

describe('API composition root', () => {
  it('registers the normalized error handler before every application route', () => {
    const errorHandler = source.indexOf('\n  .onError(')
    const firstRoutes = source.indexOf('\n  .use(registerAppRoutes(')
    expect(errorHandler).toBeGreaterThan(-1)
    expect(firstRoutes).toBeGreaterThan(-1)
    expect(errorHandler).toBeLessThan(firstRoutes)
    expect(source.indexOf('\n  .onError(', errorHandler + 1)).toBe(-1)
  })

  it('keeps /db/health behind the private token: no public path reaches PostgreSQL', () => {
    const publicPaths =
      /const ALWAYS_PUBLIC_PATHS = withApiCompatibilityPaths\(\[([^\]]*)\]\)/.exec(source)?.[1]
    expect(publicPaths?.replace(/\s/g, '')).toBe("'/health'")
    const protectedPaths =
      /const INTERNAL_TOKEN_PROTECTED_PATHS = withApiCompatibilityPaths\(\[([^\]]*)\]\)/.exec(
        source
      )?.[1]
    expect(protectedPaths).toContain("'/db/health'")
    const dbHealth = source.slice(source.indexOf(".get('/db/health'"))
    expect(dbHealth.indexOf('hasValidToken')).toBeLessThan(dbHealth.indexOf('select now()'))
  })

  it('compares the debug metrics token in constant time', () => {
    expect(source).not.toMatch(/===\s*env\.DEBUG_METRICS_TOKEN/)
    expect(source).toMatch(/secretTokensMatch\(debugTokenHeader, env\.DEBUG_METRICS_TOKEN\)/)
  })
})
