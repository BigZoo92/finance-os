/**
 * Content hashing for pre-registrations and other evaluation records that
 * must be provably unchanged after the fact (study 06 §2: "fixed before any
 * evaluation").
 *
 * Synchronous and dependency-free on purpose: the finance engine has no
 * runtime dependencies and no Node/DOM types, and `crypto.subtle.digest` is
 * asynchronous. The canonical JSON follows RFC 8785 key order. It matches
 * `canonicalJson` of `packages/db/src/ledger/canonical.ts` on plain data
 * EXCEPT for objects with integer-like keys ("2", "10"): that helper rebuilds
 * objects and lets JavaScript enumerate such keys numerically first, so it
 * would hash { "10": …, "2": … } differently. Recompute these hashes with this
 * module, not with the database helper.
 */

/** FIPS 180-4 §4.2.2: first 32 bits of the fractional parts of the cube roots of the first 64 primes. */
const ROUND_CONSTANTS = Uint32Array.from([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

/** FIPS 180-4 §5.3.3: first 32 bits of the fractional parts of the square roots of the first 8 primes. */
const INITIAL_HASH = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]

const rotateRight = (value: number, shift: number) => (value >>> shift) | (value << (32 - shift))

/**
 * UTF-8 bytes of a string (RFC 3629). Lone surrogates become U+FFFD, as
 * `TextEncoder` and Node's `Buffer.from` do, so every string has one encoding.
 */
const utf8Bytes = (text: string): number[] => {
  const bytes: number[] = []
  for (const character of text) {
    let codePoint = character.codePointAt(0) ?? 0xfffd
    if (codePoint >= 0xd800 && codePoint <= 0xdfff) {
      codePoint = 0xfffd
    }
    if (codePoint < 0x80) {
      bytes.push(codePoint)
    } else if (codePoint < 0x800) {
      bytes.push(0xc0 | (codePoint >> 6), 0x80 | (codePoint & 0x3f))
    } else if (codePoint < 0x10000) {
      bytes.push(
        0xe0 | (codePoint >> 12),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f)
      )
    } else {
      bytes.push(
        0xf0 | (codePoint >> 18),
        0x80 | ((codePoint >> 12) & 0x3f),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f)
      )
    }
  }
  return bytes
}

/**
 * SHA-256 (NIST FIPS 180-4, "Secure Hash Standard", 2015, §6.2) of the UTF-8
 * encoding of `text`, as 64 lowercase hexadecimal characters.
 */
export const sha256Hex = (text: string): string => {
  const message = utf8Bytes(text)
  const bitLength = message.length * 8
  // §5.1.1: a 1 bit, zeros up to 448 mod 512 bits, then the 64-bit big-endian length.
  const paddedLength = Math.ceil((message.length + 9) / 64) * 64
  const padded = new Uint8Array(paddedLength)
  padded.set(message)
  padded[message.length] = 0x80
  const view = new DataView(padded.buffer)
  view.setUint32(paddedLength - 8, Math.floor(bitLength / 0x1_0000_0000))
  view.setUint32(paddedLength - 4, bitLength >>> 0)

  const hash = Uint32Array.from(INITIAL_HASH)
  const schedule = new Uint32Array(64)
  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let t = 0; t < 16; t += 1) {
      schedule[t] = view.getUint32(offset + 4 * t)
    }
    for (let t = 16; t < 64; t += 1) {
      const w15 = schedule[t - 15] ?? 0
      const w2 = schedule[t - 2] ?? 0
      const sigma0 = rotateRight(w15, 7) ^ rotateRight(w15, 18) ^ (w15 >>> 3)
      const sigma1 = rotateRight(w2, 17) ^ rotateRight(w2, 19) ^ (w2 >>> 10)
      schedule[t] = (sigma1 + (schedule[t - 7] ?? 0) + sigma0 + (schedule[t - 16] ?? 0)) | 0
    }
    let [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0] = hash
    for (let t = 0; t < 64; t += 1) {
      const bigSigma1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25)
      const choose = (e & f) ^ (~e & g)
      const temporary1 =
        (h + bigSigma1 + choose + (ROUND_CONSTANTS[t] ?? 0) + (schedule[t] ?? 0)) | 0
      const bigSigma0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22)
      const majority = (a & b) ^ (a & c) ^ (b & c)
      const temporary2 = (bigSigma0 + majority) | 0
      h = g
      g = f
      f = e
      e = (d + temporary1) | 0
      d = c
      c = b
      b = a
      a = (temporary1 + temporary2) | 0
    }
    for (const [index, value] of [a, b, c, d, e, f, g, h].entries()) {
      hash[index] = ((hash[index] ?? 0) + value) | 0
    }
  }
  return Array.from(hash, word => word.toString(16).padStart(8, '0')).join('')
}

const isPlainObject = (value: object): boolean => {
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/**
 * Canonical JSON of plain data: object keys sorted by UTF-16 code units,
 * no whitespace, numbers and strings serialised as ECMAScript `JSON.stringify`
 * does, which is the JSON Canonicalization Scheme (RFC 8785, 2020, §3.2) for
 * these values. Object properties whose value is `undefined` are omitted
 * (absent optional fields). Anything else that JSON cannot represent exactly
 * — non-finite numbers, `undefined` in an array, functions, symbols, bigints,
 * dates or class instances — throws `RangeError` instead of being silently
 * coerced.
 */
export const canonicalJson = (value: unknown): string => {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return JSON.stringify(value)
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new RangeError(`Canonical JSON cannot represent ${String(value)}.`)
    }
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value
      .map((item: unknown) => {
        if (item === undefined) {
          throw new RangeError('Canonical JSON cannot represent undefined in an array.')
        }
        return canonicalJson(item)
      })
      .join(',')}]`
  }
  if (typeof value === 'object' && isPlainObject(value)) {
    const entries = Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`).join(',')}}`
  }
  throw new RangeError(`Canonical JSON cannot represent a value of type ${typeof value}.`)
}
