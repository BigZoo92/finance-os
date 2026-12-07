import { describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Duration, Effect } from 'effect'
import { runProcess } from './chess-core-runner'

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describe('chess-core runner stdout cap', () => {
  it('returns stdout under the cap', async () => {
    const output = await Effect.runPromise(
      runProcess(
        process.execPath,
        ['-e', 'process.stdout.write("ok\\n")'],
        '',
        Duration.seconds(10),
        {
          maxStdoutBytes: 1024,
        }
      )
    )
    expect(output).toBe('ok\n')
  })

  it('kills a child that writes past the cap and fails with a typed error', async () => {
    const pidFile = join(mkdtempSync(join(tmpdir(), 'chess-core-cap-')), 'pid')
    // Writes forever: without a cap the parent would buffer until memory runs out.
    const script = `require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
      const chunk = Buffer.alloc(64 * 1024, 120);
      const pump = () => { while (process.stdout.write(chunk)) {} process.stdout.once("drain", pump) };
      pump()`
    const error = await Effect.runPromise(
      runProcess(process.execPath, ['-e', script], '', Duration.seconds(20), {
        maxStdoutBytes: 256 * 1024,
      }).pipe(Effect.flip)
    )
    expect(error._tag).toBe('ChessCoreError')
    expect(error.reason).toBe('output_too_large')
    expect(error.detail).not.toContain('xxxx')
    const pid = Number(readFileSync(pidFile, 'utf8'))
    const deadline = Date.now() + 3000
    while (isAlive(pid) && Date.now() < deadline) await Bun.sleep(25)
    expect(isAlive(pid)).toBe(false)
  })
})
