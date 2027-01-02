import { describe, expect, it } from 'vitest'
import { decodeMesh } from './geometry'

describe('decodeMesh', () => {
  it('reads one quantized triangle at its byte offsets', () => {
    const buffer = new ArrayBuffer(48)
    new Int16Array(buffer, 4, 9).set([6000, 0, 0, 0, 12_000, 0, 0, 0, -3000])
    new Int8Array(buffer, 24, 12).set([127, 0, 0, 127, 0, -127, 0, 0, 0, 0, 127, 0])
    new Uint16Array(buffer, 36, 3).set([2, 1, 0])
    const mesh = decodeMesh(buffer, {
      vertices: 3,
      triangles: 1,
      positions: 4,
      normals: 24,
      indices: 36,
    })
    expect([...mesh.positions]).toEqual([1, 0, 0, 0, 2, 0, 0, 0, -0.5])
    expect([...mesh.normals]).toEqual([1, 0, 0, 0, -1, 0, 0, 0, 1])
    expect([...mesh.edges]).toEqual([1, 0, 0])
    expect(mesh.indices).toEqual(new Uint16Array([2, 1, 0]))
  })
})
