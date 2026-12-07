import { describe, expect, it } from 'bun:test'
import { formatDecimalUnits, multiplyDecimalUnits, parseDecimalUnits } from './decimal'
import { createRequestPacer } from './request-pacer'

describe('createRequestPacer', () => {
  it('spaces calls sharing a key and leaves other keys alone', async () => {
    let clock = 1_000
    const sleeps: number[] = []
    const pace = createRequestPacer({
      now: () => clock,
      sleep: async ms => {
        sleeps.push(ms)
        clock += ms
      },
    })

    await pace('withdrawals', 7500)
    await pace('withdrawals', 7500)
    clock += 2_000
    await pace('withdrawals', 7500)
    await pace('deposits', 100)

    expect(sleeps).toEqual([7500, 5500])
  })

  it('reserves slots so concurrent callers stay spaced', async () => {
    const sleeps: number[] = []
    const pace = createRequestPacer({
      now: () => 0,
      sleep: async ms => {
        sleeps.push(ms)
      },
    })

    await Promise.all([pace('myTrades', 250), pace('myTrades', 250), pace('myTrades', 250)])

    expect(sleeps).toEqual([250, 500])
  })

  it('stops waiting when the signal aborts', async () => {
    const controller = new AbortController()
    const pace = createRequestPacer({ now: () => 0 })
    await pace('fiat', 60_000)
    const waiting = pace('fiat', 60_000, controller.signal)
    controller.abort()

    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' })
  })
})

describe('decimal units', () => {
  it('parses plain and exponent notation exactly', () => {
    expect(formatDecimalUnits(parseDecimalUnits('0.1') ?? 0n)).toBe('0.1')
    expect(formatDecimalUnits(parseDecimalUnits('1e-05') ?? 0n)).toBe('0.00001')
    expect(formatDecimalUnits(parseDecimalUnits('-1.50000000') ?? 0n)).toBe('-1.5')
    expect(formatDecimalUnits(parseDecimalUnits(1e21) ?? 0n)).toBe('1000000000000000000000')
    expect(formatDecimalUnits(parseDecimalUnits('-0') ?? 1n)).toBe('0')
    const sum = [0.1, 0.2].reduce((total, value) => total + (parseDecimalUnits(value) ?? 0n), 0n)
    expect(formatDecimalUnits(sum)).toBe('0.3')
  })

  it('rejects invalid or over-precise values instead of rounding', () => {
    for (const value of ['', '.', '1,5', '1.2.3', 'abc', '1e9999', '0.0000000000000000001']) {
      expect(parseDecimalUnits(value)).toBeNull()
    }
    expect(parseDecimalUnits(Number.NaN)).toBeNull()
    expect(parseDecimalUnits(null)).toBeNull()
  })

  it('multiplies at 18 fractional digits', () => {
    const product = multiplyDecimalUnits(
      parseDecimalUnits('1.234567') ?? 0n,
      parseDecimalUnits('98.7654') ?? 0n
    )
    expect(formatDecimalUnits(product)).toBe('121.9325035818')
  })
})
