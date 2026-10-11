/**
 * Shared plumbing for the data-preservation export CLIs: strict option
 * parsing, an output directory that can never sit inside the repository,
 * owner-only files that never overwrite a previous export, environment
 * loading through packages/env, and Ctrl-C handling that keeps partial data.
 */
import { mkdir, realpath, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { getWorkerEnv } from '../../packages/env/src/index'
import { toSafeExternalInvestmentErrorMessage } from '../../packages/external-investments/src/errors'

export type WorkerEnv = ReturnType<typeof getWorkerEnv>

/** Finance-OS repository root (this file lives in scripts/exports). */
export const REPOSITORY_ROOT = fileURLToPath(new URL('../../', import.meta.url))

/** Expected failure with a message that is safe to print as is. */
export class CliError extends Error {
  constructor(
    message: string,
    readonly exitCode = 2
  ) {
    super(message)
    this.name = 'CliError'
  }
}

export type CliArgs = {
  positionals: string[]
  values: Map<string, string[]>
  flags: Set<string>
}

/**
 * Accepts `--name=value` for value options and `--name` for flags; anything
 * else is rejected without echoing its value.
 */
export const parseCliArgs = (
  argv: readonly string[],
  { valueOptions, flagOptions }: { valueOptions: readonly string[]; flagOptions: readonly string[] }
): CliArgs => {
  const args: CliArgs = { positionals: [], values: new Map(), flags: new Set() }
  for (const arg of argv) {
    if (arg === '-h') {
      args.flags.add('help')
      continue
    }
    if (!arg.startsWith('--')) {
      args.positionals.push(arg)
      continue
    }
    const separator = arg.indexOf('=')
    const name = arg.slice(2, separator === -1 ? undefined : separator)
    const value = separator === -1 ? null : arg.slice(separator + 1)
    if (value === null && (flagOptions.includes(name) || name === 'help')) {
      args.flags.add(name)
    } else if (value !== null && value.length > 0 && valueOptions.includes(name)) {
      args.values.set(name, [...(args.values.get(name) ?? []), value])
    } else {
      throw new CliError(`Unknown or malformed option --${name}. Run with --help.`)
    }
  }
  return args
}

export const singleValue = (args: CliArgs, name: string) => {
  const values = args.values.get(name) ?? []
  if (values.length > 1) {
    throw new CliError(`--${name} may only be given once.`)
  }
  return values[0] ?? null
}

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

/** `YYYY-MM-DD` as a UTC epoch, at the start (or the last millisecond) of the day. */
export const parseUtcDate = (value: string, option: string, endOfDay = false) => {
  const start = Date.parse(`${value}T00:00:00.000Z`)
  if (
    !ISO_DATE_PATTERN.test(value) ||
    Number.isNaN(start) ||
    !new Date(start).toISOString().startsWith(value)
  ) {
    throw new CliError(`--${option} must be a valid YYYY-MM-DD date.`)
  }
  return endOfDay ? start + 86_400_000 - 1 : start
}

const isCaseInsensitivePlatform = process.platform === 'darwin' || process.platform === 'win32'

export const isPathInside = (candidate: string, directory: string) => {
  const normalize = (path: string) => (isCaseInsensitivePlatform ? path.toLowerCase() : path)
  const relation = relative(normalize(directory), normalize(candidate))
  return !(relation === '..' || relation.startsWith(`..${sep}`) || isAbsolute(relation))
}

/** Resolves symbolic links through the deepest existing ancestor of `target`. */
const realpathThroughExistingAncestor = async (target: string) => {
  const missing: string[] = []
  let current = target
  for (;;) {
    try {
      return join(await realpath(current), ...missing.reverse())
    } catch (error) {
      const parent = dirname(current)
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || parent === current) {
        throw error
      }
      missing.push(basename(current))
      current = parent
    }
  }
}

/**
 * Resolves and creates (owner-only) the output directory, refusing any
 * location inside the repository, symbolic links included: exports hold
 * personal financial data and must never be committed.
 */
export const prepareOutputDirectory = async (
  requested: string,
  {
    cwd = process.cwd(),
    repositoryRoot = REPOSITORY_ROOT,
  }: { cwd?: string; repositoryRoot?: string } = {}
) => {
  const repository = await realpath(repositoryRoot)
  const refuse = () => {
    throw new CliError(
      'Refusing to write inside the Finance-OS repository: choose an output directory outside it (exports contain personal financial data).'
    )
  }
  const target = await realpathThroughExistingAncestor(resolve(cwd, requested))
  if (isPathInside(target, repository)) refuse()
  await mkdir(target, { recursive: true, mode: 0o700 })
  const created = await realpath(target)
  if (isPathInside(created, repository)) refuse()
  return created
}

/** Writes an owner-only file; never overwrites an earlier export. */
export const writePrivateFile = async (directory: string, name: string, contents: string) => {
  const path = join(directory, name)
  await writeFile(path, contents, { flag: 'wx', mode: 0o600 })
  return path
}

/** `2026-10-10T08-15-00Z`: sortable and valid in file names everywhere. */
export const fileTimestamp = (date: Date) =>
  date
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z')
    .replaceAll(':', '-')

/** Validates the environment through packages/env without ever printing a value. */
export const loadValidatedEnv = <T>(load: () => T): T => {
  try {
    return load()
  } catch (error) {
    throw new CliError(
      `${toSafeExternalInvestmentErrorMessage(error)}\nThe export CLIs validate the worker environment (packages/env getWorkerEnv): run them with the worker's .env or an equivalent environment.`
    )
  }
}

export type ExternalInvestmentSwitches = Pick<
  WorkerEnv,
  | 'EXTERNAL_INTEGRATIONS_SAFE_MODE'
  | 'EXTERNAL_INVESTMENTS_SAFE_MODE'
  | 'EXTERNAL_INVESTMENTS_ENABLED'
>

/** Honors both runtime kill switches and the provider toggle before any provider call. */
export const assertProviderCallsAllowed = (
  env: ExternalInvestmentSwitches,
  toggle: { name: 'BINANCE_SPOT_ENABLED' | 'IBKR_FLEX_ENABLED'; enabled: boolean }
) => {
  if (env.EXTERNAL_INTEGRATIONS_SAFE_MODE || env.EXTERNAL_INVESTMENTS_SAFE_MODE) {
    throw new CliError(
      'Safe mode is on (EXTERNAL_INTEGRATIONS_SAFE_MODE or EXTERNAL_INVESTMENTS_SAFE_MODE): no provider call is made.',
      3
    )
  }
  if (!env.EXTERNAL_INVESTMENTS_ENABLED || !toggle.enabled) {
    throw new CliError(
      `The provider is disabled (EXTERNAL_INVESTMENTS_ENABLED or ${toggle.name} is false): no provider call is made.`,
      3
    )
  }
}

/**
 * First Ctrl-C (or SIGTERM) aborts in-flight requests so the export can still
 * write what it fetched; a second one exits immediately.
 */
export const createInterruptSignal = (log: (line: string) => void) => {
  const controller = new AbortController()
  const onSignal = () => {
    if (controller.signal.aborted) {
      process.exit(130)
    }
    log('Interrupted: stopping and writing what was fetched (press Ctrl-C again to quit now).')
    controller.abort()
  }
  process.on('SIGINT', onSignal)
  process.on('SIGTERM', onSignal)
  return {
    signal: controller.signal,
    dispose: () => {
      process.off('SIGINT', onSignal)
      process.off('SIGTERM', onSignal)
    },
  }
}

/**
 * Last-resort guard for printed lines and written JSON: replaces any literal
 * credential value. Only long random values are scrubbed, so financial
 * numbers can never be altered by accident.
 */
export const createSecretScrubber = (secrets: readonly (string | undefined)[]) => {
  const values = secrets.filter(
    (secret): secret is string => typeof secret === 'string' && secret.length >= 12
  )
  return (text: string) =>
    values.reduce((scrubbed, secret) => scrubbed.replaceAll(secret, '[REDACTED]'), text)
}

/** Prints any failure safely: never a stack, a URL query, a token or a signature. */
export const describeCliFailure = (error: unknown) =>
  error instanceof CliError ? error.message : toSafeExternalInvestmentErrorMessage(error)
