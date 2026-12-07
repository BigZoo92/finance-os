import { describe, expect, it } from 'bun:test'
import { TaxInputError } from './internal'
import { FRENCH_TAX_RULES_2026, resolveRule, TaxRuleResolutionError } from './rules'
import type { TaxRuleKey, TaxRuleSet } from './rules'

const RULES = FRENCH_TAX_RULES_2026
const PFU_RULE = RULES.rules['pfu.incomeTaxRate']
const [PFU_VERSION] = PFU_RULE.versions
if (PFU_VERSION === undefined) {
  throw new Error('FRENCH_TAX_RULES_2026 lost its PFU version')
}

const dayAfter = (date: string) => {
  const next = new Date(`${date}T00:00:00.000Z`)
  next.setUTCDate(next.getUTCDate() + 1)
  return next.toISOString().slice(0, 10)
}

describe('FRENCH_TAX_RULES_2026', () => {
  it('carries provenance on every version and leaves no gap or overlap', () => {
    for (const key of Object.keys(RULES.rules) as TaxRuleKey[]) {
      const { versions } = RULES.rules[key]
      expect(versions.length).toBeGreaterThan(0)
      for (const [index, version] of versions.entries()) {
        expect(version.sourceUrl.startsWith('https://')).toBe(true)
        expect(version.verifiedAt).toBe('2026-10-10')
        expect(version.note.length).toBeGreaterThan(0)
        if (version.validTo !== undefined) {
          expect(version.validFrom <= version.validTo).toBe(true)
        }
        const next = versions[index + 1]
        if (next !== undefined) {
          expect(version.validTo).toBeDefined()
          expect(next.validFrom).toBe(dayAfter(version.validTo ?? ''))
        } else {
          expect(version.validTo).toBeUndefined()
        }
      }
    }
  })

  it('applies 18,6 % to revenus du patrimoine from 2025 income and 17,2 % before', () => {
    expect(resolveRule(RULES, 'socialLevies.patrimoine', '2024-12-31').value).toBe(0.172)
    const year2025 = resolveRule(RULES, 'socialLevies.patrimoine', '2025-01-01')
    expect(year2025.value).toBe(0.186)
    expect(year2025.confidence).toBe('secondary')
    const year2026 = resolveRule(RULES, 'socialLevies.patrimoine', '2026-10-10')
    expect(year2026.value).toBe(0.186)
    expect(year2026.confidence).toBe('verified')
  })

  it('applies 18,6 % to produits de placement received from 2026-01-01', () => {
    expect(resolveRule(RULES, 'socialLevies.placement', '2025-12-31').value).toBe(0.172)
    expect(resolveRule(RULES, 'socialLevies.placement', '2026-01-01').value).toBe(0.186)
  })

  it('keeps 17,2 % for assurance-vie, PEL, CEL and PEP', () => {
    expect(resolveRule(RULES, 'socialLevies.reducedRateProducts', '2026-10-10').value).toBe(0.172)
  })

  it('totals the PFU at 31,4 % in 2026', () => {
    const pfu = resolveRule(RULES, 'pfu.incomeTaxRate', '2026-10-10').value
    const levies = resolveRule(RULES, 'socialLevies.patrimoine', '2026-10-10').value
    expect(pfu).toBe(0.128)
    expect(pfu + levies).toBeCloseTo(0.314, 10)
  })

  it('exposes the crypto, PEA, assurance-vie, PER and livret parameters', () => {
    const date = '2026-10-10'
    expect(resolveRule(RULES, 'crypto.annualExemptionThresholdEur', date).value).toBe(305)
    expect(resolveRule(RULES, 'crypto.lossCarryForwardYears', date).value).toBe(0)
    expect(resolveRule(RULES, 'crypto.exchangeWithoutSoulteDeferred', date).value).toBe(true)
    expect(resolveRule(RULES, 'pea.holdingPeriodYears', date).value).toBe(5)
    expect(resolveRule(RULES, 'assuranceVie.annualAllowanceSingleEur', date).value).toBe(4600)
    expect(resolveRule(RULES, 'assuranceVie.annualAllowanceCoupleEur', date).value).toBe(9200)
    expect(resolveRule(RULES, 'per.voluntaryContributionsDeductible', date).value).toBe(true)
    expect(resolveRule(RULES, 'lep.exempt', date).value).toBe(true)
  })

  it('returns the provenance with the resolved value', () => {
    const resolved = resolveRule(RULES, 'securities.lossCarryForwardYears', '2026-10-10')
    expect(resolved).toMatchObject({
      key: 'securities.lossCarryForwardYears',
      ruleSetId: RULES.id,
      resolvedFor: '2026-10-10',
      value: 10,
      sourceUrl: 'https://www.service-public.gouv.fr/particuliers/vosdroits/F21618',
    })
  })
})

describe('resolveRule', () => {
  it('fails loudly before the first version', () => {
    expect(() => resolveRule(RULES, 'crypto.incomeTaxRate', '2018-12-31')).toThrow(
      TaxRuleResolutionError
    )
  })

  it('rejects malformed dates', () => {
    expect(() => resolveRule(RULES, 'pfu.incomeTaxRate', '2026-13-01')).toThrow(TaxInputError)
  })

  it('fails loudly on overlapping versions', () => {
    const overlapping: TaxRuleSet = {
      ...RULES,
      id: 'overlap',
      rules: {
        ...RULES.rules,
        'pfu.incomeTaxRate': {
          ...PFU_RULE,
          versions: [PFU_VERSION, { ...PFU_VERSION, validFrom: '2027-01-01', value: 0.15 }],
        },
      },
    }
    expect(() => resolveRule(overlapping, 'pfu.incomeTaxRate', '2027-06-01')).toThrow(
      TaxRuleResolutionError
    )
  })

  it('selects a later version of a versioned rule set by date', () => {
    const amended: TaxRuleSet = {
      ...RULES,
      id: 'amended',
      rules: {
        ...RULES.rules,
        'pfu.incomeTaxRate': {
          ...PFU_RULE,
          versions: [
            { ...PFU_VERSION, validTo: '2026-12-31' },
            { ...PFU_VERSION, value: 0.158, validFrom: '2027-01-01' },
          ],
        },
      },
    }
    expect(resolveRule(amended, 'pfu.incomeTaxRate', '2026-12-31').value).toBe(0.128)
    expect(resolveRule(amended, 'pfu.incomeTaxRate', '2027-01-01').value).toBe(0.158)
  })
})
