import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { DOMAIN_IDS } from '@/domains/registry'

const APP_ROUTES = fileURLToPath(new URL('./_app', import.meta.url))

const routeFiles = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return routeFiles(path)
    return entry.name.endsWith('.tsx') && !entry.name.startsWith('-') ? [path] : []
  })

const DOMAIN_PATTERN = new RegExp(`staticData: \\{[^}]*domain: '(${DOMAIN_IDS.join('|')})'`)

describe('shell routes declare their domain', () => {
  const files = routeFiles(APP_ROUTES).map(path => relative(APP_ROUTES, path))

  it('keeps the hub at / without a domain', () => {
    expect(files).toContain('index.tsx')
    expect(readFileSync(join(APP_ROUTES, 'index.tsx'), 'utf8')).not.toMatch(DOMAIN_PATTERN)
  })

  it('gives every other shell route a registered domain (theming, nav, demo badge)', () => {
    const missing = files
      .filter(file => file !== 'index.tsx')
      .filter(file => !DOMAIN_PATTERN.test(readFileSync(join(APP_ROUTES, file), 'utf8')))
    expect(missing).toEqual([])
  })

  it('serves the Finance cockpit at /finance', () => {
    const cockpit = readFileSync(join(APP_ROUTES, 'finance/index.tsx'), 'utf8')
    expect(cockpit).toContain("createFileRoute('/_app/finance/')")
    expect(cockpit).toMatch(/domain: 'finance'/)
  })
})
