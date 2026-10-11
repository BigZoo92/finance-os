import { describe, expect, it } from 'vitest'
import {
  chainView,
  cycleResultView,
  formatDecisionDate,
  gateCheckView,
  policyView,
  taxView,
  timingLabel,
} from './labels'

describe('decision labels', () => {
  it('keeps an unknown tax unknown and shows a negative tax as a saving', () => {
    expect(taxView(null)).toEqual({ kind: 'unknown', label: 'Impôt inconnu' })
    expect(taxView(-120)).toEqual({ kind: 'saving', label: 'Économie d’impôt', amountEur: 120 })
    expect(taxView(0)).toEqual({ kind: 'estimated', label: 'Impôt estimé', amountEur: 0 })
  })

  it('describes when to act', () => {
    expect(timingLabel({ mode: 'now', notAfter: '2026-12-31', condition: null })).toBe(
      'Maintenant, avant le 31 déc. 2026'
    )
    expect(timingLabel({ mode: 'staged', notAfter: null, condition: 'x' })).toBe('Par étapes')
    expect(
      timingLabel({ mode: 'on_condition', notAfter: null, condition: 'dépenses renseignées' })
    ).toBe('Sous condition : dépenses renseignées')
    expect(timingLabel({ mode: 'on_date', notAfter: '2027-01-15', condition: null })).toBe(
      'À date : 15 janv. 2027'
    )
  })

  it('formats dates on a fixed calendar so SSR and hydration agree', () => {
    expect(formatDecisionDate('2026-10-01')).toBe('1 oct. 2026')
    // 23:30 UTC on 30 September is already 1 October in Paris.
    expect(formatDecisionDate('2026-09-30T23:30:00.000Z')).toBe('1 oct. 2026')
    expect(formatDecisionDate(null)).toBeNull()
  })

  it('reports the journal integrity and shows any anomaly', () => {
    expect(chainView({ verified: true, checked: 2, problems: 0 })).toEqual({
      tone: 'positive',
      label: 'Journal intègre : 2 décisions vérifiées',
    })
    expect(chainView({ verified: false, checked: 3, problems: 1 })).toEqual({
      tone: 'negative',
      label: 'Journal à vérifier : 1 anomalie sur 3 décisions',
    })
  })

  it('says when the policy is the default one not yet validated', () => {
    const provenance = { engineVersion: 'e', policyVersionId: null, rules: [] }
    expect(policyView({ ...provenance, policyApprovedBy: 'seed' }).tone).toBe('attention')
    expect(policyView({ ...provenance, policyApprovedBy: 'owner' }).label).toBe('Validée par vous')
  })

  it('says honestly that a cycle produced nothing new', () => {
    expect(
      cycleResultView({ ok: true, requestId: 'req', status: 'unchanged', episodeId: 'ep' }).label
    ).toBe('Rien n’a changé depuis la dernière décision : aucun nouvel épisode')
    expect(
      cycleResultView({
        ok: true,
        requestId: 'req',
        status: 'appended',
        episodeId: 'ep',
        hash: 'h',
        verdict: 'ACT',
        recommendations: 3,
        withdrawn: 0,
        flash: { emitted: 1, suppressed: 0 },
        notifications: 1,
      }).label
    ).toBe('Nouvelle décision enregistrée : Agir, 3 recommandations')
  })

  it('hides technical identifiers in risk gate details', () => {
    expect(
      gateCheckView({ check: 'pea_eligibility_known', passed: false, detail: 'ep:BUY:pea:x' })
    ).toEqual({ label: 'Éligibilité PEA connue', detail: null })
    expect(
      gateCheckView({ check: 'buys_funded', passed: true, detail: '7 600 € d’achats' })
    ).toEqual({ label: 'Achats financés', detail: '7 600 € d’achats' })
  })
})
