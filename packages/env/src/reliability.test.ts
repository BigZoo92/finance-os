import { describe, expect, it } from 'bun:test'
import { z } from 'zod'
import {
  pickReliabilityEnv,
  RELIABILITY_ENV_NAMES,
  reliabilityApiEnvShape,
  reliabilityWorkerEnvShape,
} from './reliability'

const worker = z.object(reliabilityWorkerEnvShape)
const api = z.object(reliabilityApiEnvShape)

describe('reliability env shapes', () => {
  it('accepts an empty environment and keeps every name absent (defaults stay in the reader)', () => {
    const parsed = worker.parse({})
    expect(Object.values(pickReliabilityEnv(parsed)).every(value => value === undefined)).toBe(true)
  })

  it('keeps valid values as trimmed strings', () => {
    const parsed = worker.parse({
      RELIABILITY_ENABLED: ' TRUE ',
      RELIABILITY_DISCORD_MODE: 'live',
      REPAIR_MODE: 'b',
      REPAIR_COOLDOWN_MINUTES: '60',
      REPAIR_DISABLED_PROVIDERS: 'enedis, riot',
      REPAIR_MODE_C_BUDGET_DAILY_USD: '1.50',
    })
    expect(pickReliabilityEnv(parsed)).toMatchObject({
      RELIABILITY_ENABLED: 'TRUE',
      RELIABILITY_DISCORD_MODE: 'live',
      REPAIR_MODE: 'b',
      REPAIR_COOLDOWN_MINUTES: '60',
      REPAIR_DISABLED_PROVIDERS: 'enedis, riot',
      REPAIR_MODE_C_BUDGET_DAILY_USD: '1.50',
    })
  })

  it('rejects typos instead of silently falling back', () => {
    for (const invalid of [
      { RELIABILITY_ENABLED: 'ture' },
      { RELIABILITY_DISCORD_MODE: 'loud' },
      { REPAIR_MODE: 'D' },
      { REPAIR_MAX_ATTEMPTS: '-1' },
      { REPAIR_MODE_C_BUDGET_RUN_USD: '1e3' },
    ]) {
      expect(worker.safeParse(invalid).success).toBe(false)
    }
  })

  it('keeps the paid mode key out of the API shape', () => {
    expect('REPAIR_MODE_C_API_KEY' in reliabilityApiEnvShape).toBe(false)
    expect(RELIABILITY_ENV_NAMES).toContain('REPAIR_MODE_C_API_KEY')
    expect(Object.keys(api.parse({ REPAIR_MODE_C_API_KEY: 'x' }))).not.toContain(
      'REPAIR_MODE_C_API_KEY'
    )
  })
})
