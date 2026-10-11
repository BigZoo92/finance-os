import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * Content-addressed storage for raw provider payloads (Flex XML statements,
 * exports). The SHA-256 of the exact bytes is the identity: storing the same
 * payload twice is a no-op, and a stored payload can be re-parsed later.
 * The first stored description of a payload is kept, never rewritten.
 */

export type RawArtifactMetadataValue =
  | string
  | number
  | boolean
  | null
  | RawArtifactMetadataValue[]
  | { [key: string]: RawArtifactMetadataValue }

/** Descriptive, JSON-serializable metadata. Never credentials, tokens or signed URLs. */
export type RawArtifactMetadata = { [key: string]: RawArtifactMetadataValue }

export type RawArtifactInput = {
  provider: string
  kind: string
  contentType: string
  body: Uint8Array
  retrievedAt: Date
  metadata: RawArtifactMetadata
}

export type RawArtifactRef = { sha256: string; size: number }

export type RawArtifactSink = {
  /** Stores the body under its SHA-256. Idempotent: the same bytes always return the same ref. */
  put: (artifact: RawArtifactInput) => Promise<RawArtifactRef>
}

/** JSON description stored next to each artifact (the filesystem sidecar). */
export type RawArtifactRecord = {
  sha256: string
  size: number
  provider: string
  kind: string
  contentType: string
  retrievedAt: string
  metadata: RawArtifactMetadata
}

const SECRET_KEY_PATTERN =
  /token|secret|signature|password|passphrase|authorization|cookie|api[-_]?key|private[-_]?key/i
const SECRET_VALUE_PATTERN =
  /(?:signature|token|apikey|api_key|secret)=|[?&]t=|x-mbx-apikey|bearer\s|^https?:\/\/\S*\?/i
const LABEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const CONTENT_TYPE_PATTERN = /^[\x21-\x7E][\x20-\x7E]{0,254}$/
const SHA256_PATTERN = /^[0-9a-f]{64}$/

export const sha256Hex = (body: Uint8Array) => createHash('sha256').update(body).digest('hex')

const assertSafeMetadataValue = (value: unknown, path: string): void => {
  if (value === null || typeof value === 'boolean') {
    return
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new TypeError(`Raw artifact ${path} must be a finite number.`)
    }
    return
  }
  if (typeof value === 'string') {
    if (SECRET_VALUE_PATTERN.test(value)) {
      throw new TypeError(`Raw artifact ${path} looks like a credential or a signed URL.`)
    }
    return
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertSafeMetadataValue(item, `${path}[${index}]`))
    return
  }
  if (typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (SECRET_KEY_PATTERN.test(key)) {
        throw new TypeError(`Raw artifact ${path}.${key} looks like a credential.`)
      }
      assertSafeMetadataValue(item, `${path}.${key}`)
    }
    return
  }
  throw new TypeError(`Raw artifact ${path} is not JSON-serializable.`)
}

/**
 * Rejects an artifact before anything is written: labels must be short
 * identifiers, the timestamp valid and the metadata free of secret-looking
 * keys or values (tokens, signatures, signed URLs).
 */
export const assertValidRawArtifact = (artifact: RawArtifactInput) => {
  if (!LABEL_PATTERN.test(artifact.provider) || !LABEL_PATTERN.test(artifact.kind)) {
    throw new TypeError('Raw artifact provider and kind must be short identifiers.')
  }
  if (!CONTENT_TYPE_PATTERN.test(artifact.contentType)) {
    throw new TypeError('Raw artifact contentType must be a printable media type.')
  }
  if (!(artifact.body instanceof Uint8Array)) {
    throw new TypeError('Raw artifact body must be a Uint8Array.')
  }
  if (Number.isNaN(artifact.retrievedAt.getTime())) {
    throw new TypeError('Raw artifact retrievedAt must be a valid date.')
  }
  assertSafeMetadataValue(artifact.metadata, 'metadata')
}

const toRecord = (artifact: RawArtifactInput, ref: RawArtifactRef): RawArtifactRecord => ({
  sha256: ref.sha256,
  size: ref.size,
  provider: artifact.provider,
  kind: artifact.kind,
  contentType: artifact.contentType,
  retrievedAt: artifact.retrievedAt.toISOString(),
  metadata: artifact.metadata,
})

export type StoredRawArtifact = { body: Uint8Array; record: RawArtifactRecord }

export type InMemoryRawArtifactSink = RawArtifactSink & {
  get: (sha256: string) => StoredRawArtifact | null
  list: () => RawArtifactRecord[]
}

/** Process-local sink for tests and dry runs. */
export const createInMemoryRawArtifactSink = (): InMemoryRawArtifactSink => {
  const artifacts = new Map<string, StoredRawArtifact>()

  return {
    put: async artifact => {
      assertValidRawArtifact(artifact)
      const ref = { sha256: sha256Hex(artifact.body), size: artifact.body.byteLength }
      if (!artifacts.has(ref.sha256)) {
        artifacts.set(ref.sha256, { body: artifact.body.slice(), record: toRecord(artifact, ref) })
      }
      return ref
    },
    get: sha256 => artifacts.get(sha256) ?? null,
    list: () => [...artifacts.values()].map(entry => entry.record),
  }
}

const hasErrorCode = (error: unknown, code: string) =>
  error instanceof Error && (error as NodeJS.ErrnoException).code === code

const fileSize = async (path: string) => {
  try {
    return (await stat(path)).size
  } catch (error) {
    if (hasErrorCode(error, 'ENOENT')) {
      return null
    }
    throw error
  }
}

export type FileSystemRawArtifactSink = RawArtifactSink & {
  /** `<root>/<sha256[0..2]>/<sha256>`; the sidecar is the same path plus `.json`. */
  artifactPath: (sha256: string) => string
  read: (sha256: string) => Promise<StoredRawArtifact>
}

/**
 * Filesystem sink: `<root>/<sha256[0..2]>/<sha256>` holds the exact bytes and
 * `<sha256>.json` beside it the {@link RawArtifactRecord}. Every file is
 * written owner-only to a temporary name and renamed into place, so a crash
 * never leaves a truncated artifact or sidecar under its final name. Renames
 * work on any local filesystem, including exFAT backup drives.
 */
export const createFileSystemRawArtifactSink = ({
  root,
}: {
  root: string
}): FileSystemRawArtifactSink => {
  const artifactPath = (sha256: string) => {
    if (!SHA256_PATTERN.test(sha256)) {
      throw new TypeError('Raw artifact address must be a lowercase SHA-256 hex digest.')
    }
    return join(root, sha256.slice(0, 2), sha256)
  }

  const writeAtomically = async (path: string, data: Uint8Array | string) => {
    const temporaryPath = `${path}.${randomUUID()}.tmp`
    try {
      await writeFile(temporaryPath, data, { flag: 'wx', mode: 0o600 })
      await rename(temporaryPath, path)
    } finally {
      await rm(temporaryPath, { force: true })
    }
  }

  return {
    artifactPath,
    put: async artifact => {
      assertValidRawArtifact(artifact)
      const ref = { sha256: sha256Hex(artifact.body), size: artifact.body.byteLength }
      const bodyPath = artifactPath(ref.sha256)
      await mkdir(join(root, ref.sha256.slice(0, 2)), { recursive: true, mode: 0o700 })

      const existingSize = await fileSize(bodyPath)
      if (existingSize === null) {
        await writeAtomically(bodyPath, artifact.body)
      } else if (existingSize !== ref.size) {
        throw new Error(
          `Raw artifact ${ref.sha256} on disk has ${existingSize} bytes, expected ${ref.size}; refusing to continue on a corrupted store.`
        )
      }

      const sidecarPath = `${bodyPath}.json`
      if ((await fileSize(sidecarPath)) === null) {
        await writeAtomically(sidecarPath, `${JSON.stringify(toRecord(artifact, ref), null, 2)}\n`)
      }
      return ref
    },
    read: async sha256 => {
      const path = artifactPath(sha256)
      const [body, record] = await Promise.all([readFile(path), readFile(`${path}.json`, 'utf8')])
      return { body: new Uint8Array(body), record: JSON.parse(record) as RawArtifactRecord }
    },
  }
}
