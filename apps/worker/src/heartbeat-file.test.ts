import { afterEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HEARTBEAT_FILE_MODE, writeHeartbeatFile } from './heartbeat-file'

const previousUmask = process.umask()
afterEach(() => {
  process.umask(previousUmask)
})

const modeOf = (path: string) => statSync(path).mode & 0o777

describe('writeHeartbeatFile', () => {
  it('writes epoch milliseconds readable by the ops-alerts uid, whatever the umask', async () => {
    process.umask(0o077)
    const path = join(mkdtempSync(join(tmpdir(), 'heartbeat-')), 'worker-heartbeat')

    await writeHeartbeatFile(path, 1_765_000_000_000)

    expect(readFileSync(path, 'utf8')).toBe('1765000000000')
    expect(modeOf(path)).toBe(0o644)
    expect(HEARTBEAT_FILE_MODE).toBe(0o644)
  })

  it('repairs a stricter pre-existing file and never widens beyond owner write', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'heartbeat-')), 'worker-heartbeat')
    writeFileSync(path, 'old', { mode: 0o600 })

    await writeHeartbeatFile(path, 42)

    expect(readFileSync(path, 'utf8')).toBe('42')
    expect(modeOf(path) & 0o022).toBe(0)
    expect(modeOf(path) & 0o004).toBe(0o004)
  })
})
