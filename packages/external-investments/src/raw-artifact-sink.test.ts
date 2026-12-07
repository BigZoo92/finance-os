import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createFileSystemRawArtifactSink,
  createInMemoryRawArtifactSink,
  type RawArtifactInput,
} from './raw-artifact-sink'

/** SHA-256("abc"), FIPS 180-2 test vector. */
const ABC_SHA256 = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'

const artifact = (overrides: Partial<RawArtifactInput> = {}): RawArtifactInput => ({
  provider: 'ibkr',
  kind: 'flex_statement',
  contentType: 'application/xml',
  body: new TextEncoder().encode('abc'),
  retrievedAt: new Date('2026-10-10T08:00:00.000Z'),
  metadata: { queryIdMasked: '***123', accountIds: ['U1234567'] },
  ...overrides,
})

describe('createInMemoryRawArtifactSink', () => {
  it('addresses content by its SHA-256 and stores it once', async () => {
    const sink = createInMemoryRawArtifactSink()

    const first = await sink.put(artifact())
    const second = await sink.put(
      artifact({
        retrievedAt: new Date('2026-10-11T08:00:00.000Z'),
        metadata: { queryIdMasked: '***999' },
      })
    )

    expect(first).toEqual({ sha256: ABC_SHA256, size: 3 })
    expect(second).toEqual(first)
    expect(sink.list()).toHaveLength(1)
    expect(sink.get(ABC_SHA256)?.record).toMatchObject({
      retrievedAt: '2026-10-10T08:00:00.000Z',
      metadata: { queryIdMasked: '***123' },
    })
    expect(new TextDecoder().decode(sink.get(ABC_SHA256)?.body)).toBe('abc')
  })

  it('gives different bytes different addresses', async () => {
    const sink = createInMemoryRawArtifactSink()

    const abc = await sink.put(artifact())
    const abd = await sink.put(artifact({ body: new TextEncoder().encode('abd') }))

    expect(abd.sha256).not.toBe(abc.sha256)
    expect(sink.list()).toHaveLength(2)
  })

  it('rejects secret-looking metadata before storing anything', async () => {
    const sink = createInMemoryRawArtifactSink()

    await expect(sink.put(artifact({ metadata: { token: 'abc' } }))).rejects.toThrow(/credential/)
    await expect(sink.put(artifact({ metadata: { nested: { apiKey: 'abc' } } }))).rejects.toThrow(
      /credential/
    )
    await expect(
      sink.put(artifact({ metadata: { url: 'https://example.test/x?a=1&signature=abc' } }))
    ).rejects.toThrow(/signed URL/)
    await expect(
      sink.put(artifact({ metadata: { request: 'SendRequest?t=123456&q=1' } }))
    ).rejects.toThrow(/signed URL/)
    expect(sink.list()).toHaveLength(0)
  })
})

describe('createFileSystemRawArtifactSink', () => {
  let root = ''

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'finance-os-raw-artifacts-'))
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('writes <root>/<sha[0..2]>/<sha> with an owner-only JSON sidecar', async () => {
    const sink = createFileSystemRawArtifactSink({ root })

    const ref = await sink.put(artifact())

    const bodyPath = join(root, 'ba', ABC_SHA256)
    expect(ref).toEqual({ sha256: ABC_SHA256, size: 3 })
    expect(sink.artifactPath(ABC_SHA256)).toBe(bodyPath)
    expect(await readFile(bodyPath, 'utf8')).toBe('abc')
    expect(JSON.parse(await readFile(`${bodyPath}.json`, 'utf8'))).toEqual({
      sha256: ABC_SHA256,
      size: 3,
      provider: 'ibkr',
      kind: 'flex_statement',
      contentType: 'application/xml',
      retrievedAt: '2026-10-10T08:00:00.000Z',
      metadata: { queryIdMasked: '***123', accountIds: ['U1234567'] },
    })
    expect((await stat(bodyPath)).mode & 0o777).toBe(0o600)
    expect((await stat(`${bodyPath}.json`)).mode & 0o777).toBe(0o600)
    expect((await sink.read(ABC_SHA256)).record.sha256).toBe(ABC_SHA256)
  })

  it('is idempotent and keeps the first description', async () => {
    const sink = createFileSystemRawArtifactSink({ root })

    await sink.put(artifact())
    const again = await sink.put(
      artifact({
        retrievedAt: new Date('2026-12-01T00:00:00.000Z'),
        metadata: { queryIdMasked: '***999' },
      })
    )

    expect(again).toEqual({ sha256: ABC_SHA256, size: 3 })
    expect((await readdir(join(root, 'ba'))).sort()).toEqual([ABC_SHA256, `${ABC_SHA256}.json`])
    const record = JSON.parse(await readFile(join(root, 'ba', `${ABC_SHA256}.json`), 'utf8'))
    expect(record.retrievedAt).toBe('2026-10-10T08:00:00.000Z')
    expect(record.metadata.queryIdMasked).toBe('***123')
  })

  it('refuses to continue on a stored artifact whose size does not match its address', async () => {
    const sink = createFileSystemRawArtifactSink({ root })
    await sink.put(artifact())
    await writeFile(join(root, 'ba', ABC_SHA256), 'abcd')

    await expect(sink.put(artifact())).rejects.toThrow(/corrupted/)
  })

  it('never writes artifacts with secret-looking metadata or invalid addresses', async () => {
    const sink = createFileSystemRawArtifactSink({ root })

    await expect(sink.put(artifact({ metadata: { password: 'x' } }))).rejects.toThrow(/credential/)
    expect(await readdir(root)).toEqual([])
    expect(() => sink.artifactPath('../etc/passwd')).toThrow(/SHA-256/)
  })
})
