import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import Ajv2020 from 'ajv/dist/2020'

const contracts = new URL('../../../contracts/', import.meta.url)
const read = (path: string) => readFileSync(new URL(path, contracts), 'utf8')
const lines = (text: string) => text.split('\n').filter(line => line.trim().length > 0)

const validatorFor = (schemaFile: string) => {
  const ajv = new Ajv2020({ allErrors: true, strict: false })
  return ajv.compile(JSON.parse(read(schemaFile)))
}

describe('shared chess contracts (same fixtures as the Rust tests)', () => {
  it('validates the chess-game golden fixture', () => {
    const validate = validatorFor('chess-game.schema.json')
    const records = lines(read('fixtures/chess-game/rules.jsonl')).map(line => JSON.parse(line))
    expect(records).toHaveLength(10)
    for (const record of records) {
      expect(validate(record), JSON.stringify(validate.errors)).toBe(true)
    }
    expect(records.filter(r => r.kind === 'error').map(r => r.code)).toEqual([
      'UNSUPPORTED_VARIANT',
      'ILLEGAL_MOVE',
      'MALFORMED_PGN',
    ])
  })

  it('validates the chess-analysis fixtures and records the engine', () => {
    const validate = validatorFor('chess-analysis.schema.json')
    for (const file of ['scholars-mate.stockfish.jsonl', 'scholars-mate.fake-engine.jsonl']) {
      for (const line of lines(read(`fixtures/chess-analysis/${file}`))) {
        const record = JSON.parse(line)
        expect(validate(record), JSON.stringify(validate.errors)).toBe(true)
        expect(record.engine.name.length).toBeGreaterThan(0)
      }
    }
  })

  it('rejects a score carrying both cp and mate (contract §7)', () => {
    const validate = validatorFor('chess-analysis.schema.json')
    const record = JSON.parse(
      lines(read('fixtures/chess-analysis/scholars-mate.stockfish.jsonl'))[0] ?? '{}'
    )
    record.positions[0].lines[0].score = { cp: 10, mate: 3 }
    expect(validate(record)).toBe(false)
  })

  it('validates every showcase record against the schemas', () => {
    const data = new URL('../data/showcase/', import.meta.url)
    const gameValidate = validatorFor('chess-game.schema.json')
    const analysisValidate = validatorFor('chess-analysis.schema.json')
    const unzip = (file: string) =>
      lines(gunzipSync(readFileSync(new URL(file, data))).toString('utf8'))
    const games = unzip('games.jsonl.gz')
    const analyses = unzip('analysis.jsonl.gz')
    expect(games.length).toBeGreaterThanOrEqual(60)
    for (const line of games)
      expect(gameValidate(JSON.parse(line)), JSON.stringify(gameValidate.errors)).toBe(true)
    for (const line of analyses) {
      const record = JSON.parse(line)
      expect(analysisValidate(record), JSON.stringify(analysisValidate.errors)).toBe(true)
      expect(record.engine.name).toBe('Stockfish 19')
    }
  })
})
