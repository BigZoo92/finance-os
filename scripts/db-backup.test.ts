import { describe, expect, it } from 'bun:test'
import { type BackupManifest, compareCounts, parseCounts } from './db-backup'

const manifest = (
  before: Record<string, number>,
  after: Record<string, number>
): BackupManifest => ({
  format: 'finance-os-pg-backup/1',
  createdAt: '2026-10-11T17:39:30.000Z',
  database: 'finance_os',
  serverVersion: '16.13',
  dumpFile: 'finance_os.dump',
  sizeBytes: 1,
  sha256: 'x',
  counts: { before, after },
  migrations: { count: 44, lastHash: 'h' },
  appendOnlyTriggers: 33,
  decisionEpisodes: 0,
  decisionChainHead: null,
})

describe('db backup verification', () => {
  it('parses psql count output', () => {
    expect(parseCounts('public.a|3\ndrizzle.__drizzle_migrations|44\n')).toEqual({
      'public.a': 3,
      'drizzle.__drizzle_migrations': 44,
    })
  })

  it('accepts counts within the before/after range of a backup taken under writes', () => {
    const checks = compareCounts(manifest({ 'public.a': 10 }, { 'public.a': 12 }), {
      'public.a': 11,
    })
    expect(checks).toEqual([
      { check: 'rows:public.a', passed: true, detail: '11 restored, expected 10-12' },
    ])
  })

  it('fails on missing rows, a missing table and an unexpected table', () => {
    const checks = compareCounts(
      manifest({ 'public.a': 5, 'public.b': 2 }, { 'public.a': 5, 'public.b': 2 }),
      {
        'public.a': 4,
        'public.c': 1,
      }
    )
    expect(checks.map(check => [check.check, check.passed])).toEqual([
      ['rows:public.a', false],
      ['rows:public.b', false],
      ['rows:public.c', false],
    ])
  })
})
