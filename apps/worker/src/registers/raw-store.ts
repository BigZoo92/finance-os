import { createHash, randomUUID } from 'node:crypto'
import { mkdir, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/**
 * Content-addressed store for the downloaded register files:
 * `<root>/<sha256[0..2]>/<sha256>`, the same layout as the shared filesystem
 * raw-artifact sink, so this module can give way to it once that sink is
 * exported by its package. The same bytes are stored once; a write goes to a
 * temporary name first, so a crash never leaves a truncated artifact under
 * its final name.
 */
export type StoredRawArtifact = { sha256: string; sizeBytes: number; storageUri: string }

export type RawArtifactStore = {
  put: (body: Uint8Array) => Promise<StoredRawArtifact>
}

const exists = async (path: string) => {
  try {
    await stat(path)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

export const createFileRawArtifactStore = ({ root }: { root: string }): RawArtifactStore => ({
  put: async body => {
    const sha256 = createHash('sha256').update(body).digest('hex')
    const directory = join(root, sha256.slice(0, 2))
    const path = join(directory, sha256)
    const stored = { sha256, sizeBytes: body.byteLength, storageUri: pathToFileURL(path).href }
    if (await exists(path)) return stored

    await mkdir(directory, { recursive: true, mode: 0o700 })
    const temporaryPath = `${path}.${randomUUID()}.tmp`
    try {
      await writeFile(temporaryPath, body, { flag: 'wx', mode: 0o600 })
      await rename(temporaryPath, path)
    } catch (error) {
      await unlink(temporaryPath).catch(() => undefined)
      throw error
    }
    return stored
  },
})
