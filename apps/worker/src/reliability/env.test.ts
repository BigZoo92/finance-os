import { describe, expect, it } from 'bun:test'
import { pickReliabilityEnv } from '@finance-os/env'
import { readReliabilityConfig } from '@finance-os/integrations'

describe('reliability config through the env schema', () => {
  it('keeps the runtime defaults when nothing is set', () => {
    expect(readReliabilityConfig(pickReliabilityEnv({}))).toEqual(readReliabilityConfig({}))
    const config = readReliabilityConfig(pickReliabilityEnv({}))
    expect(config.enabled).toBe(false)
    expect(config.settings.discordMode).toBe('dry_run')
    expect(config.repair.enabled).toBe(false)
    expect(config.repair.mode).toBe('A')
    expect(config.modeC.enabled).toBe(false)
  })

  it('passes validated values through unchanged', () => {
    const config = readReliabilityConfig(
      pickReliabilityEnv({
        RELIABILITY_ENABLED: 'true',
        REPAIR_MODE: 'C',
        REPAIR_MAX_ATTEMPTS: '5',
      })
    )
    expect(config.enabled).toBe(true)
    expect(config.repair.mode).toBe('C')
    expect(config.repair.maxAttemptsPerFingerprint).toBe(5)
  })
})
