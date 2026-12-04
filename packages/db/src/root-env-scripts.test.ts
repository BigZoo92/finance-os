import { describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/*
 * `pnpm db:migrate` and the seeds run from packages/db, where Bun's automatic
 * .env loading cannot see the repository root .env. The package scripts pass
 * it explicitly; a missing file is ignored and an already supplied variable
 * (CI, Compose) wins. No database is reached: the URL points to a closed port.
 */

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repoRoot = resolve(packageDir, '../..')
const ROOT_ENV_FLAG = '--env-file=../../.env'

const packageScripts = (
  JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8')) as {
    scripts: Record<string, string>
  }
).scripts
const rootScripts = (
  JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as {
    scripts: Record<string, string>
  }
).scripts

const runMigrate = (envFile: string, databaseUrl?: string) => {
  const { DATABASE_URL: _ignored, ...inherited } = process.env
  const result = Bun.spawnSync({
    cmd: [process.execPath, `--env-file=${envFile}`, 'src/migrate.ts'],
    cwd: packageDir,
    env: { ...inherited, ...(databaseUrl ? { DATABASE_URL: databaseUrl } : {}) },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  return { exitCode: result.exitCode, output: `${result.stdout}${result.stderr}` }
}

describe('database scripts read the root .env', () => {
  it('loads the root .env in the migrate and seed package scripts', () => {
    for (const name of ['db:migrate', 'db:seed:intelligence', 'db:seed:recurring-costs']) {
      expect(packageScripts[name]).toStartWith(`bun ${ROOT_ENV_FLAG} src/`)
    }
    expect(resolve(packageDir, '../../.env')).toBe(join(repoRoot, '.env'))
  })

  it('exposes the migrate and seed commands from the repository root', () => {
    expect(rootScripts['db:migrate']).toBe('pnpm --filter @finance-os/db db:migrate')
    expect(rootScripts['db:seed:intelligence']).toBe(
      'pnpm --filter @finance-os/db db:seed:intelligence'
    )
  })

  it('takes DATABASE_URL from the env file when the environment has none', () => {
    const dir = mkdtempSync(join(tmpdir(), 'finance-os-db-env-'))
    const envFile = join(dir, '.env')
    writeFileSync(envFile, 'DATABASE_URL=postgres://user:pass@127.0.0.1:1/closed\n')

    const result = runMigrate(envFile)

    expect(result.output).not.toContain('DATABASE_URL is missing')
    expect(result.output).toContain('db migrations starting')
    expect(result.exitCode).toBe(1)
  })

  it('lets an explicitly supplied DATABASE_URL win over the env file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'finance-os-db-env-'))
    const envFile = join(dir, '.env')
    writeFileSync(envFile, 'DATABASE_URL=postgres://from-file@127.0.0.1:1/closed\n')

    const result = Bun.spawnSync({
      cmd: [
        process.execPath,
        `--env-file=${envFile}`,
        '-e',
        'process.stdout.write(process.env.DATABASE_URL ?? "")',
      ],
      cwd: packageDir,
      env: { ...process.env, DATABASE_URL: 'postgres://explicit@127.0.0.1:2/ci' },
      stdout: 'pipe',
    })

    expect(String(result.stdout)).toBe('postgres://explicit@127.0.0.1:2/ci')
  })

  it('still fails clearly without an env file or a DATABASE_URL (CI and Docker set it)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'finance-os-db-env-'))

    const result = runMigrate(join(dir, 'absent.env'))

    expect(result.output).toContain('DATABASE_URL is missing')
    expect(result.exitCode).toBe(2)
  })
})
