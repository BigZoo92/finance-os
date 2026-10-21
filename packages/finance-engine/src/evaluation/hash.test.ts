import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'
import { canonicalJson, sha256Hex } from './hash'
import { createPrng } from './prng'

describe('sha256Hex', () => {
  it('reproduces the FIPS 180-4 / NIST CAVP test vectors', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    )
    expect(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'
    )
    expect(
      sha256Hex(
        'abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu'
      )
    ).toBe('cf5b16a778af8380036ce59e7b0492370b249b11e8f07a51afac45037afee9d1')
    expect(sha256Hex('a'.repeat(1_000_000))).toBe(
      'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0'
    )
  })

  it('matches node:crypto on UTF-8 text across the padding boundaries', () => {
    const prng = createPrng(1501)
    const alphabet = ['a', 'Z', '0', ' ', 'é', '€', '漢', '😀', '\n', '"']
    for (let length = 0; length < 140; length += 1) {
      const text = Array.from(
        { length },
        () => alphabet[prng.integer(alphabet.length)] ?? 'a'
      ).join('')
      expect(sha256Hex(text)).toBe(createHash('sha256').update(text, 'utf8').digest('hex'))
    }
    // A lone surrogate is encoded as U+FFFD, as Node does.
    expect(sha256Hex('a\ud800b')).toBe(
      createHash('sha256').update('a\ud800b', 'utf8').digest('hex')
    )
  })
})

describe('canonicalJson', () => {
  it('sorts keys recursively and drops undefined properties', () => {
    expect(canonicalJson({ b: 1, a: { d: [3, { z: true, y: null }], c: 'x' }, e: undefined })).toBe(
      '{"a":{"c":"x","d":[3,{"y":null,"z":true}]},"b":1}'
    )
    // UTF-16 code-unit order, as RFC 8785 and Array.prototype.sort.
    expect(canonicalJson({ é: 1, z: 2, Z: 3, '€': 4 })).toBe('{"Z":3,"z":2,"é":1,"€":4}')
    // Integer-like keys too, unlike JSON.stringify's property order.
    expect(canonicalJson({ '2': 'b', '10': 'a' })).toBe('{"10":"a","2":"b"}')
    expect(canonicalJson(Object.assign(Object.create(null) as object, { b: 2, a: 1 }))).toBe(
      '{"a":1,"b":2}'
    )
  })

  it('serialises numbers and strings like JSON.stringify', () => {
    expect(canonicalJson([1e21, 0.1, -0, 1.5e-7, 'a"b\\c\n'])).toBe(
      '[1e+21,0.1,0,1.5e-7,"a\\"b\\\\c\\n"]'
    )
    expect(canonicalJson('😀')).toBe('"😀"')
  })

  it('refuses values JSON cannot represent exactly', () => {
    expect(() => canonicalJson(Number.NaN)).toThrow(RangeError)
    expect(() => canonicalJson({ a: Number.POSITIVE_INFINITY })).toThrow(RangeError)
    expect(() => canonicalJson([1, undefined])).toThrow(RangeError)
    expect(() => canonicalJson(new Date(0))).toThrow(RangeError)
    expect(() => canonicalJson(() => 1)).toThrow(RangeError)
    expect(() => canonicalJson(10n)).toThrow(RangeError)
    expect(() => canonicalJson(undefined)).toThrow(RangeError)
  })
})
