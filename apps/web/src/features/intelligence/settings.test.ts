import type { DecisionSettingsDto, HeldInstrumentDto } from '@finance-os/api-contract/intelligence'
import { describe, expect, it } from 'vitest'
import { ApiRequestError } from '@/lib/api'
import {
  buildClassificationBody,
  buildHouseholdBody,
  buildPolicyBody,
  classificationDraftFrom,
  coreTargetTotalPercent,
  householdDraftFrom,
  policyDraftFrom,
  settingsMutationErrorMessage,
} from './settings'

const household: NonNullable<DecisionSettingsDto['household']> = {
  effectiveFrom: '2026-01-01',
  declaredBy: 'owner',
  essentialMonthlySpendEur: 2_200,
  monthlyNetIncomeEur: 3_600,
  incomeStability: 'stable',
  bufferMonthsOverride: null,
  riskTolerance: 'medium',
  maxDrawdownTolerance: 0.25,
  marginalTaxRate: 0.3,
  taxParts: 1,
  lepEligible: false,
}

const seedPolicy: NonNullable<DecisionSettingsDto['policy']> = {
  coreTargets: { equity: 0.6, bond: 0.3, money_market: 0.1 },
  bands: { equity: 0.05, bond: 0.05 },
  singleLineCap: 0.1,
  singleLineBand: 0.02,
  cryptoCap: 0.05,
  satelliteCap: 0,
  minActionGainEur: 20,
  rationale: 'Politique par défaut, pas encore validée par le propriétaire.',
  effectiveFrom: null,
  approvedBy: 'seed',
}

describe('household profile body', () => {
  it('starts a new version from the one in force, in French decimals', () => {
    expect(householdDraftFrom(household)).toEqual({
      essentialMonthlySpendEur: '2200',
      monthlyNetIncomeEur: '3600',
      incomeStability: 'stable',
      bufferMonthsOverride: '',
      riskTolerance: 'medium',
      maxDrawdownTolerancePct: '25',
      marginalTaxRatePct: '30',
      taxParts: '1',
      lepEligible: 'no',
      note: '',
    })
  })

  it('sends every nullable field, percentages as ratios, and the note only when given', () => {
    const result = buildHouseholdBody({
      ...householdDraftFrom(household),
      essentialMonthlySpendEur: '2 450,5',
      bufferMonthsOverride: '6',
      maxDrawdownTolerancePct: '17,5',
      monthlyNetIncomeEur: '',
      riskTolerance: 'unknown',
      lepEligible: 'unknown',
      note: '  Nouveau loyer  ',
    })

    expect(result).toEqual({
      ok: true,
      body: {
        essentialMonthlySpendEur: 2450.5,
        monthlyNetIncomeEur: null,
        incomeStability: 'stable',
        bufferMonthsOverride: 6,
        riskTolerance: null,
        maxDrawdownTolerance: 0.175,
        marginalTaxRate: 0.3,
        taxParts: 1,
        lepEligible: null,
        note: 'Nouveau loyer',
      },
    })
  })

  it('requires the essential spending and the income stability before anything is sent', () => {
    const result = buildHouseholdBody(householdDraftFrom(null))

    expect(result).toEqual({
      ok: false,
      errors: {
        essentialMonthlySpendEur:
          'Indiquez vos dépenses essentielles mensuelles (montant positif).',
        incomeStability: 'Choisissez la stabilité de vos revenus.',
      },
    })
  })

  it('rejects values outside the contract with a field message', () => {
    const result = buildHouseholdBody({
      ...householdDraftFrom(household),
      essentialMonthlySpendEur: 'douze',
      bufferMonthsOverride: '40',
      marginalTaxRatePct: '140',
      taxParts: '0',
    })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors).toEqual({
      essentialMonthlySpendEur: 'Indiquez vos dépenses essentielles mensuelles (montant positif).',
      bufferMonthsOverride: 'Le tampon imposé est compris entre 0 et 36 mois.',
      marginalTaxRate: 'Le taux marginal est compris entre 0 et 100 %.',
      taxParts: 'Le nombre de parts est compris entre 1 et 20.',
    })
  })
})

describe('policy body', () => {
  it('starts from the policy in force with an empty rationale', () => {
    const draft = policyDraftFrom(seedPolicy)

    expect(draft.targets).toEqual({
      equity: '60',
      bond: '30',
      money_market: '10',
      euro_fund: '',
      real_estate: '',
    })
    expect(draft.bands.equity).toBe('5')
    expect(draft.singleLineBandPct).toBe('2')
    expect(draft.rationale).toBe('')
    expect(coreTargetTotalPercent(draft)).toBe(100)
  })

  it('sends targets that total 100 % as ratios, with a satellite fixed at 0', () => {
    const result = buildPolicyBody({
      ...policyDraftFrom(seedPolicy),
      targets: {
        equity: '33,3',
        bond: '33,3',
        money_market: '33,4',
        euro_fund: '0',
        real_estate: '',
      },
      bands: { equity: '4', bond: '', money_market: '2', euro_fund: '9', real_estate: '' },
      minActionGainEur: '25',
      rationale: '  Trois tiers.  ',
    })

    expect(result).toEqual({
      ok: true,
      body: {
        coreTargets: { equity: 0.333, bond: 0.333, money_market: 0.334 },
        bands: { equity: 0.04, money_market: 0.02 },
        singleLineCap: 0.1,
        singleLineBand: 0.02,
        cryptoCap: 0.05,
        satelliteCap: 0,
        minActionGainEur: 25,
        rationale: 'Trois tiers.',
      },
    })
  })

  it('refuses targets that do not total 100 % and a missing rationale', () => {
    const draft = {
      ...policyDraftFrom(seedPolicy),
      targets: { equity: '70', bond: '20', money_market: '', euro_fund: '', real_estate: '' },
    }

    expect(coreTargetTotalPercent(draft)).toBe(90)
    expect(buildPolicyBody(draft)).toEqual({
      ok: false,
      errors: {
        coreTargets: 'Les cibles du socle doivent totaliser 100 %.',
        rationale: 'Expliquez pourquoi vous validez cette politique (1000 caractères au plus).',
      },
    })
  })

  it('reports a target out of range before the 100 % rule', () => {
    const result = buildPolicyBody({
      ...policyDraftFrom(seedPolicy),
      targets: { equity: '150', bond: '-50', money_market: '', euro_fund: '', real_estate: '' },
      cryptoCapPct: '60',
      rationale: 'x',
    })

    expect(result).toEqual({
      ok: false,
      errors: {
        coreTargets: 'Chaque cible est comprise entre 0 et 100 %.',
        cryptoCap: 'Le budget crypto est compris entre 0 et 50 %.',
      },
    })
  })

  it('reads an unreadable target as an invalid total', () => {
    expect(
      coreTargetTotalPercent({
        ...policyDraftFrom(seedPolicy),
        targets: { equity: 'beaucoup', bond: '', money_market: '', euro_fund: '', real_estate: '' },
      })
    ).toBeNull()
  })
})

describe('classification body', () => {
  const unclassified: HeldInstrumentDto = {
    instrumentId: 'isin:IE00B4L5Y983',
    name: 'ETF Monde (fictif)',
    isin: 'IE00B4L5Y983',
    kind: 'etf',
    assetClass: 'unclassified',
    isBroadIndex: false,
    peaEligible: null,
    source: 'inferred',
    accountIds: ['cto'],
  }

  it('requires a class for an unclassified line', () => {
    expect(buildClassificationBody(classificationDraftFrom(unclassified))).toEqual({
      ok: false,
      errors: { assetClass: 'Choisissez une classe d’actifs.' },
    })
  })

  it('declares the broad index flag and an explicit unknown PEA eligibility', () => {
    const result = buildClassificationBody({
      ...classificationDraftFrom(unclassified),
      assetClass: 'equity',
      isBroadIndex: 'yes',
      note: ' MSCI World ',
    })

    expect(result).toEqual({
      ok: true,
      body: { assetClass: 'equity', isBroadIndex: true, peaEligible: null, note: 'MSCI World' },
    })
  })

  it('rejects a note over the contract limit', () => {
    const result = buildClassificationBody({
      ...classificationDraftFrom(unclassified),
      assetClass: 'bond',
      note: 'x'.repeat(281),
    })

    expect(result).toEqual({
      ok: false,
      errors: { note: 'La note est limitée à 280 caractères.' },
    })
  })
})

describe('settingsMutationErrorMessage', () => {
  const failure = (status: number) =>
    new ApiRequestError({ message: 'x', status, url: 'http://api-internal/x', path: '/x' })

  it('names a refused body and an unknown instrument without internal details', () => {
    expect(settingsMutationErrorMessage(failure(400))).toBe(
      'Valeurs refusées. Vérifiez le formulaire.'
    )
    expect(settingsMutationErrorMessage(failure(404))).toBe(
      'Instrument introuvable. Actualisez la liste.'
    )
    expect(settingsMutationErrorMessage(failure(403))).toBe('Action réservée au mode admin.')
  })
})
