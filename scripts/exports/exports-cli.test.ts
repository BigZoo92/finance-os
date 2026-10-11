import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ExternalInvestmentFetch } from '../../packages/external-investments/src/types'
import { type BinanceExportEnv, runBinanceHistoryCli } from './binance-history'
import {
  CliError,
  createSecretScrubber,
  parseCliArgs,
  prepareOutputDirectory,
  REPOSITORY_ROOT,
} from './cli-support'
import { type IbkrArchiveEnv, runIbkrFlexArchiveCli } from './ibkr-flex-archive'
import { runTradeRepublicImportCheckCli } from './trade-republic-import-check'

const NOW = new Date('2026-10-10T12:00:00.000Z')
const API_KEY = 'cli-test-binance-api-key-0123456789'
const API_SECRET = 'cli-test-binance-api-secret-0123456789'
const FLEX_TOKEN = '123456789012345678901234'
const instantSleep = async () => {}

let workspace = ''

beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'finance-os-exports-'))
})

afterEach(async () => {
  await rm(workspace, { recursive: true, force: true })
})

const binanceEnv = (overrides: Partial<BinanceExportEnv> = {}): BinanceExportEnv => ({
  EXTERNAL_INTEGRATIONS_SAFE_MODE: false,
  EXTERNAL_INVESTMENTS_SAFE_MODE: false,
  EXTERNAL_INVESTMENTS_ENABLED: true,
  BINANCE_SPOT_ENABLED: true,
  BINANCE_SPOT_API_KEY: API_KEY,
  BINANCE_SPOT_API_SECRET: API_SECRET,
  BINANCE_SPOT_BASE_URL: 'https://api.binance.test',
  BINANCE_SPOT_RECV_WINDOW_MS: 5000,
  BINANCE_SPOT_TIMEOUT_MS: 1000,
  ...overrides,
})

/** Binance's clock runs 2 s ahead of the local one in these tests. */
const SERVER_CLOCK_AHEAD_MS = 2000
const signedTimestamps: number[] = []

const binanceFetch: ExternalInvestmentFetch = async (input, init) => {
  expect(init?.method).toBe('GET')
  const { pathname, searchParams } = new URL(String(input))
  const timestamp = searchParams.get('timestamp')
  if (timestamp) signedTimestamps.push(Number(timestamp))
  if (pathname === '/api/v3/time') {
    return Response.json({ serverTime: NOW.getTime() + SERVER_CLOCK_AHEAD_MS })
  }
  if (pathname === '/api/v3/account') {
    return Response.json({ balances: [{ asset: 'BTC', free: '0.5', locked: '0' }] })
  }
  if (pathname === '/api/v3/exchangeInfo') return Response.json({ symbols: [] })
  if (pathname === '/sapi/v1/convert/tradeFlow') return Response.json({ list: [] })
  if (pathname === '/sapi/v1/asset/dribblet') return Response.json({ userAssetDribblets: [] })
  if (pathname === '/sapi/v1/asset/assetDividend') return Response.json({ rows: [] })
  if (pathname.startsWith('/sapi/v1/fiat/')) return Response.json({ data: [], success: true })
  return Response.json([])
}

const collect = () => {
  const lines: string[] = []
  return { lines, write: (line: string) => lines.push(line) }
}

describe('export CLI support', () => {
  it('refuses output directories inside the repository, symbolic links included', async () => {
    await expect(prepareOutputDirectory(join(REPOSITORY_ROOT, 'exports-out'))).rejects.toThrow(
      /inside the Finance-OS repository/
    )
    await expect(prepareOutputDirectory('.', { cwd: REPOSITORY_ROOT })).rejects.toThrow(CliError)
    const link = join(workspace, 'link-to-repo')
    await symlink(REPOSITORY_ROOT, link)
    await expect(prepareOutputDirectory(join(link, 'nested', 'out'))).rejects.toThrow(
      /inside the Finance-OS repository/
    )
  })

  it('creates an owner-only output directory outside the repository', async () => {
    const directory = await prepareOutputDirectory(join(workspace, 'exports', 'binance'))

    expect((await stat(directory)).isDirectory()).toBe(true)
    expect((await stat(directory)).mode & 0o777).toBe(0o700)
  })

  it('rejects unknown options without echoing their value', () => {
    const attempt = () =>
      parseCliArgs(['out', '--api-secret=do-not-echo'], {
        valueOptions: ['since'],
        flagOptions: [],
      })

    expect(attempt).toThrow(CliError)
    expect(attempt).toThrow(/--api-secret/)
    expect(attempt).not.toThrow(/do-not-echo/)
  })

  it('scrubs literal credentials but leaves short values alone', () => {
    const scrub = createSecretScrubber([API_KEY, '123'])

    expect(scrub(`key ${API_KEY} amount 123`)).toBe('key [REDACTED] amount 123')
  })
})

describe('binance-history CLI', () => {
  it('writes the bundle and the reconciliation report without printing secrets', async () => {
    signedTimestamps.length = 0
    const output = join(workspace, 'binance')
    const progress = collect()
    const summary = collect()

    const exitCode = await runBinanceHistoryCli([output, '--since=2026-09-01'], {
      loadEnv: () => binanceEnv(),
      fetchImpl: binanceFetch,
      log: progress.write,
      print: summary.write,
      now: () => NOW,
      sleep: instantSleep,
    })

    expect(exitCode).toBe(0)
    const files = (await readdir(output)).sort()
    expect(files).toEqual([
      'binance-history-2026-10-10T12-00-00Z.json',
      'binance-reconciliation-2026-10-10T12-00-00Z.json',
    ])
    for (const file of files) {
      expect((await stat(join(output, file))).mode & 0o777).toBe(0o600)
    }
    const bundle = JSON.parse(await readFile(join(output, files[0] ?? ''), 'utf8'))
    const report = JSON.parse(await readFile(join(output, files[1] ?? ''), 'utf8'))
    expect(bundle.complete).toBe(true)
    expect(bundle.range.since).toBe('2026-09-01T00:00:00.000Z')
    expect(report.unexplained.map((row: { asset: string }) => row.asset)).toEqual(['BTC'])
    const printed = [...progress.lines, ...summary.lines].join('\n')
    expect(printed).toContain('Reconciliation: 0 assets matched, 1 unexplained')
    expect(printed).toContain('local clock is 2000 ms off Binance')
    expect(printed).not.toContain(API_KEY)
    expect(printed).not.toContain(API_SECRET)
    expect(JSON.stringify([bundle, report])).not.toContain(API_SECRET)
    // Signed requests carry the exchange-corrected time.
    expect(signedTimestamps.length).toBeGreaterThan(0)
    expect(new Set(signedTimestamps)).toEqual(new Set([NOW.getTime() + SERVER_CLOCK_AHEAD_MS]))
  })

  it('still writes a partial export when the account call is rejected, with a hint', async () => {
    const output = join(workspace, 'binance-rejected')
    const summary = collect()
    const rejectingFetch: ExternalInvestmentFetch = async (input, init) =>
      new URL(String(input)).pathname === '/api/v3/account'
        ? new Response('{"code":-2015}', { status: 401 })
        : binanceFetch(input, init)

    const exitCode = await runBinanceHistoryCli([output], {
      loadEnv: () => binanceEnv(),
      fetchImpl: rejectingFetch,
      log: () => {},
      print: summary.write,
      now: () => NOW,
      sleep: instantSleep,
    })

    expect(exitCode).toBe(1)
    expect(summary.lines[0]).toBe(
      'Binance export INCOMPLETE (stopped: PROVIDER_CREDENTIALS_INVALID (HTTP 401) during account)'
    )
    expect(summary.lines[1]).toContain('hint: check the API key')
    expect(await readdir(output)).toHaveLength(2)
  })

  it('refuses to call Binance in safe mode, when disabled or without credentials', async () => {
    let calls = 0
    const countingFetch: ExternalInvestmentFetch = async (input, init) => {
      calls += 1
      return binanceFetch(input, init)
    }
    const run = (env: BinanceExportEnv) =>
      runBinanceHistoryCli([join(workspace, 'refused')], {
        loadEnv: () => env,
        fetchImpl: countingFetch,
        log: () => {},
        print: () => {},
        now: () => NOW,
      })

    await expect(run(binanceEnv({ EXTERNAL_INVESTMENTS_SAFE_MODE: true }))).rejects.toMatchObject({
      exitCode: 3,
    })
    await expect(run(binanceEnv({ BINANCE_SPOT_ENABLED: false }))).rejects.toMatchObject({
      exitCode: 3,
    })
    const { BINANCE_SPOT_API_SECRET: _secret, ...withoutSecret } = binanceEnv()
    await expect(run(withoutSecret)).rejects.toThrow(/not both configured/)
    expect(calls).toBe(0)
  })

  it('reports invalid environments without printing values', async () => {
    const failure = runBinanceHistoryCli([join(workspace, 'env')], {
      loadEnv: () => {
        throw new Error(
          'Invalid environment variables:\n{"DATABASE_URL":["DATABASE_URL is required"]}'
        )
      },
      log: () => {},
      print: () => {},
    })

    await expect(failure).rejects.toThrow(/DATABASE_URL is required[\s\S]*worker environment/)
  })
})

describe('ibkr-flex-archive CLI', () => {
  it('archives the raw statements and a manifest without the token or full query ids', async () => {
    const output = join(workspace, 'ibkr')
    const summary = collect()
    const env: IbkrArchiveEnv = {
      EXTERNAL_INTEGRATIONS_SAFE_MODE: false,
      EXTERNAL_INVESTMENTS_SAFE_MODE: false,
      EXTERNAL_INVESTMENTS_ENABLED: true,
      IBKR_FLEX_ENABLED: true,
      IBKR_FLEX_TOKEN: FLEX_TOKEN,
      IBKR_FLEX_QUERY_IDS: ['9182736'],
      IBKR_FLEX_BASE_URL: 'https://ndcdyn.interactivebrokers.test',
      IBKR_FLEX_USER_AGENT: 'finance-os-test/1.0',
      IBKR_FLEX_TIMEOUT_MS: 1000,
    }
    const fetchImpl: ExternalInvestmentFetch = async input =>
      String(input).includes('/SendRequest')
        ? new Response(
            '<FlexStatementResponse><Status>Success</Status><ReferenceCode>REF1</ReferenceCode></FlexStatementResponse>'
          )
        : new Response(
            '<FlexQueryResponse><FlexStatements count="1"><FlexStatement accountId="U7654321" fromDate="20250101" toDate="20251231" /></FlexStatements></FlexQueryResponse>'
          )

    const exitCode = await runIbkrFlexArchiveCli([output, '--from=2025-01-01', '--to=2025-12-31'], {
      loadEnv: () => env,
      fetchImpl,
      log: () => {},
      print: summary.write,
      now: () => NOW,
      sleep: instantSleep,
    })

    expect(exitCode).toBe(0)
    const entries = await readdir(output)
    const manifestName = entries.find(entry => entry.startsWith('ibkr-flex-archive-'))
    expect(manifestName).toBe('ibkr-flex-archive-2026-10-10T12-00-00Z.json')
    const manifest = await readFile(join(output, manifestName ?? ''), 'utf8')
    const [entry] = JSON.parse(manifest).entries
    const stored = await readFile(
      join(output, 'raw-artifacts', entry.sha256.slice(0, 2), entry.sha256),
      'utf8'
    )
    expect(stored).toContain('<FlexStatement accountId="U7654321"')
    const persisted = `${manifest}${summary.lines.join('\n')}`
    expect(persisted).not.toContain(FLEX_TOKEN)
    expect(persisted).not.toContain('9182736')
    expect(persisted).toContain('***736')
  })

  it('rejects a partial or future range before any provider call', async () => {
    const run = (argv: string[]) =>
      runIbkrFlexArchiveCli([join(workspace, 'ibkr-range'), ...argv], {
        loadEnv: () => {
          throw new Error('must not load the environment')
        },
        log: () => {},
        print: () => {},
        now: () => NOW,
      })

    await expect(run(['--from=2025-01-01'])).rejects.toThrow(/given together/)
    await expect(run(['--from=2025-01-01', '--to=2027-01-01'])).rejects.toThrow(/future/)
    await expect(run(['--from=2025-12-31', '--to=2025-01-01'])).rejects.toThrow(/after --to/)
  })
})

describe('trade-republic-import-check CLI', () => {
  it('prints a summary and exits 0 for a valid file, 1 with per-row errors otherwise', async () => {
    const header = 'date,type,isin,name,quantity,unit_price,amount,fees,taxes,currency,account'
    const valid = join(workspace, 'valid.csv')
    const invalid = join(workspace, 'invalid.csv')
    await writeFile(valid, `${header}\n2025-01-06,DEPOSIT,,Virement,,,1000,,,EUR,PEA\n`)
    await writeFile(invalid, `${header}\n2025-01-07,BUY,US0378331006,Apple,1,100,-100,,,USD,CTO\n`)
    const validOutput = collect()
    const invalidOutput = collect()

    expect(
      await runTradeRepublicImportCheckCli([valid], { print: validOutput.write, now: () => NOW })
    ).toBe(0)
    expect(
      await runTradeRepublicImportCheckCli([invalid], {
        print: invalidOutput.write,
        now: () => NOW,
      })
    ).toBe(1)
    expect(validOutput.lines).toContain('Net cash:   PEA EUR 1000 over 1 row(s)')
    expect(invalidOutput.lines.join('\n')).toContain('line 2 [isin] INVALID_ISIN')
  })
})
