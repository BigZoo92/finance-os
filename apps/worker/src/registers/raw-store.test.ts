import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createFileRawArtifactStore } from './raw-store'

describe('createFileRawArtifactStore', () => {
  it('stores the exact bytes once under their SHA-256', async () => {
    const root = await mkdtemp(join(tmpdir(), 'finance-os-raw-'))
    const store = createFileRawArtifactStore({ root })
    const body = new TextEncoder().encode(
      `${String.fromCharCode(0xfeff)}ae_lei_name,ae_lei\nTrade Republic Bank GmbH,5299009IFX1XTKDY4568\n`
    )
    const sha256 = createHash('sha256').update(body).digest('hex')

    const first = await store.put(body)
    const second = await store.put(body)

    expect(first).toEqual(second)
    expect(first.sha256).toBe(sha256)
    expect(first.sizeBytes).toBe(body.byteLength)
    const path = fileURLToPath(first.storageUri)
    expect(path).toBe(join(root, sha256.slice(0, 2), sha256))
    expect(new Uint8Array(await readFile(path))).toEqual(body)
    // No temporary file left behind.
    expect(await readdir(join(root, sha256.slice(0, 2)))).toEqual([sha256])
  })
})
