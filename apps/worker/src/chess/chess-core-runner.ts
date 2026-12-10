import { spawn } from 'node:child_process'
import { Context, Data, type Duration, Effect, Layer } from 'effect'

/**
 * Runs the `chess-core` CLI (Rust) as a child process: JSON Lines on stdin,
 * JSON Lines on stdout. Interruption, timeout or stdout past `maxStdoutBytes`
 * kills the process (SIGKILL after SIGTERM), so a cancelled job never leaves an
 * engine running and a runaway child cannot exhaust the worker's memory.
 */

/** Default stdout cap: far above a batch of analysed games, far below the worker heap. */
export const DEFAULT_MAX_STDOUT_BYTES = 64 * 1024 * 1024

export interface RunProcessOptions {
  readonly maxStdoutBytes?: number
}

export class ChessCoreError extends Data.TaggedError('ChessCoreError')<{
  readonly reason: 'spawn' | 'exit' | 'timeout' | 'output_too_large'
  readonly exitCode: number | null
  /** First stderr line only, never the payload. */
  readonly detail: string
}> {}

export interface ChessCoreRunnerShape {
  readonly run: (
    args: readonly string[],
    stdin: string,
    timeout: Duration.DurationInput
  ) => Effect.Effect<string, ChessCoreError>
}

export class ChessCoreRunner extends Context.Tag('ChessCoreRunner')<
  ChessCoreRunner,
  ChessCoreRunnerShape
>() {}

export const runProcess = (
  binary: string,
  args: readonly string[],
  stdin: string,
  timeout: Duration.DurationInput,
  options: RunProcessOptions = {}
): Effect.Effect<string, ChessCoreError> =>
  Effect.async<string, ChessCoreError>(resume => {
    const maxStdoutBytes = options.maxStdoutBytes ?? DEFAULT_MAX_STDOUT_BYTES
    let settled = false
    const child = spawn(binary, [...args], { stdio: ['pipe', 'pipe', 'pipe'] })
    const out: Buffer[] = []
    let outBytes = 0
    let stderrFirstLine = ''
    const kill = () => {
      if (child.exitCode !== null || child.signalCode !== null) return
      child.kill('SIGTERM')
      setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
      }, 500).unref()
    }
    child.stdout.on('data', (chunk: Buffer) => {
      if (settled) return
      outBytes += chunk.length
      if (outBytes > maxStdoutBytes) {
        settled = true
        out.length = 0
        child.stdout.destroy()
        kill()
        resume(
          Effect.fail(
            new ChessCoreError({
              reason: 'output_too_large',
              exitCode: null,
              detail: `chess-core stdout exceeded ${maxStdoutBytes} bytes`,
            })
          )
        )
        return
      }
      out.push(chunk)
    })
    child.stderr.on('data', (chunk: Buffer) => {
      if (!stderrFirstLine)
        stderrFirstLine = chunk.toString('utf8').split('\n')[0]?.slice(0, 200) ?? ''
    })
    child.on('error', error => {
      if (settled) return
      settled = true
      resume(
        Effect.fail(
          new ChessCoreError({
            reason: 'spawn',
            exitCode: null,
            detail: error.message.slice(0, 200),
          })
        )
      )
    })
    child.on('close', code => {
      if (settled) return
      settled = true
      if (code === 0) resume(Effect.succeed(Buffer.concat(out).toString('utf8')))
      else
        resume(
          Effect.fail(
            new ChessCoreError({ reason: 'exit', exitCode: code, detail: stderrFirstLine })
          )
        )
    })
    child.stdin.on('error', () => {
      // The process may exit before reading all input; the close handler reports it.
    })
    child.stdin.end(stdin)
    return Effect.sync(() => {
      settled = true
      kill()
    })
  }).pipe(
    Effect.timeoutFail({
      duration: timeout,
      onTimeout: () =>
        new ChessCoreError({ reason: 'timeout', exitCode: null, detail: 'chess-core timed out' }),
    })
  )

export const ChessCoreRunnerLive = (binary: string, options: RunProcessOptions = {}) =>
  Layer.succeed(ChessCoreRunner, {
    run: (args, stdin, timeout) => runProcess(binary, args, stdin, timeout, options),
  })
