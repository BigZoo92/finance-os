import { describe, expect, it } from 'bun:test'
import { mkdtemp, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  type BackupManifest,
  compareCounts,
  DEFAULT_WAL_ARCHIVE,
  parseBackupLabel,
  parseCounts,
  planBaseBackupRetention,
  updateBackupStatus,
  walCleanupCommand,
} from './db-backup'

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

  it('keeps the latest backup and verification in an owner-only status file', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'finance-os-status-'))
    await updateBackupStatus(directory, {
      latestBackup: {
        completedAt: '2026-10-21T02:00:00.000Z',
        dumpFile: 'a.dump',
        database: 'finance_os',
      },
    })
    const status = await updateBackupStatus(directory, {
      latestVerify: { completedAt: '2026-10-21T03:00:00.000Z', dumpFile: 'a.dump', passed: true },
    })
    expect(status).toEqual({
      format: 'finance-os-backup-status/1',
      latestBackup: {
        completedAt: '2026-10-21T02:00:00.000Z',
        dumpFile: 'a.dump',
        database: 'finance_os',
      },
      latestVerify: { completedAt: '2026-10-21T03:00:00.000Z', dumpFile: 'a.dump', passed: true },
    })
    const path = join(directory, 'backup-status.json')
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual(status)
    expect((await stat(path)).mode & 0o777).toBe(0o600)
  })
})

// pg_basebackup 16 writes this label at the root of base.tar.
const LABEL = `START WAL LOCATION: 0/5000028 (file 000000010000000000000005)
CHECKPOINT LOCATION: 0/5000060
BACKUP METHOD: streamed
BACKUP FROM: primary
START TIME: 2026-10-23 13:05:12 UTC
LABEL: pg_basebackup base backup
START TIMELINE: 1
`

describe('base backup retention (bounded WAL archive)', () => {
  it('reads the start segment and timeline of a base backup', () => {
    expect(parseBackupLabel(LABEL)).toEqual({
      startSegment: '000000010000000000000005',
      timeline: 1,
    })
  })

  it('refuses a label without a start location', () => {
    expect(() => parseBackupLabel('LABEL: something else\n')).toThrow('not a base backup')
  })

  it('keeps the newest base backups and lists only older base backups for removal', () => {
    const plan = planBaseBackupRetention(
      [
        'base-2026-10-20T02-00-00Z.tar.gz.sha256',
        'base-2026-10-21T02-00-00Z.tar.gz',
        'base-2026-10-19T02-00-00Z.tar.gz',
        'finance_os-2026-10-19T02-00-00Z.dump',
        'base-2026-10-20T02-00-00Z.tar.gz',
        'backup-status.json',
      ],
      2
    )
    expect(plan).toEqual({
      keep: ['base-2026-10-20T02-00-00Z.tar.gz', 'base-2026-10-21T02-00-00Z.tar.gz'],
      remove: ['base-2026-10-19T02-00-00Z.tar.gz'],
      oldestKept: 'base-2026-10-20T02-00-00Z.tar.gz',
    })
  })

  it('removes nothing while there are no more backups than the retention', () => {
    expect(planBaseBackupRetention(['base-2026-10-21T02-00-00Z.tar.gz'], 3)).toEqual({
      keep: ['base-2026-10-21T02-00-00Z.tar.gz'],
      remove: [],
      oldestKept: 'base-2026-10-21T02-00-00Z.tar.gz',
    })
  })

  it('rejects a retention below one and a directory without a base backup', () => {
    expect(() => planBaseBackupRetention(['base-2026-10-21T02-00-00Z.tar.gz'], 0)).toThrow(
      'at least 1'
    )
    expect(() => planBaseBackupRetention(['base-2026-10-21T02-00-00Z.tar.gz'], 1.5)).toThrow(
      'at least 1'
    )
    expect(() => planBaseBackupRetention(['notes.txt'], 2)).toThrow('No base backup')
  })

  it('prunes compressed and plain segments strictly before the oldest kept start segment', () => {
    expect(walCleanupCommand('pg', DEFAULT_WAL_ARCHIVE, '000000010000000000000005')).toEqual([
      'docker',
      'exec',
      '-u',
      'postgres',
      'pg',
      'pg_archivecleanup',
      '-d',
      '-x',
      '.gz',
      '/var/lib/postgresql/wal-archive',
      '000000010000000000000005',
    ])
  })

  it('refuses a malformed segment or archive path (never a broad deletion)', () => {
    expect(() => walCleanupCommand('pg', DEFAULT_WAL_ARCHIVE, '0000000100000000')).toThrow()
    expect(() =>
      walCleanupCommand('pg', DEFAULT_WAL_ARCHIVE, '000000010000000000000005; rm')
    ).toThrow()
    expect(() => walCleanupCommand('pg', 'wal-archive', '000000010000000000000005')).toThrow()
    expect(() => walCleanupCommand('pg', '/var/lib/../..', '000000010000000000000005')).toThrow()
  })
})
