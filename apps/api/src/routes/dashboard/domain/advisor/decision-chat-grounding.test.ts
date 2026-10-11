import { describe, expect, it } from 'bun:test'
import type { ChatGroundedAnswer } from '@finance-os/ai'
import { getDemoInvestmentsView } from '../intelligence/demo-decision'
import {
  createFigureVerifier,
  readFigure,
  toDecisionChatGrounding,
  verifyDecisionChatAnswer,
} from './decision-chat-grounding'

const grounding = toDecisionChatGrounding(getDemoInvestmentsView())
const { context } = grounding

const answerWith = (overrides: Partial<ChatGroundedAnswer>): ChatGroundedAnswer => ({
  answer: 'La décision reprend la politique validée.',
  citations: [],
  assumptions: [],
  caveats: [],
  simulations: [],
  ...overrides,
})

describe('readFigure', () => {
  it('reads French, English and grouped figures', () => {
    expect(readFigure('7 600')).toEqual([{ value: 7600, decimals: 0 }])
    expect(readFigure('7\u202f600,50')).toEqual([{ value: 7600.5, decimals: 2 }])
    expect(readFigure('1.234,56')).toEqual([{ value: 1234.56, decimals: 2 }])
    expect(readFigure('1,234,567')).toEqual([{ value: 1234567, decimals: 0 }])
    expect(readFigure('9,6')).toEqual([{ value: 9.6, decimals: 1 }])
  })

  it('keeps both readings of an ambiguous separator', () => {
    expect(readFigure('1,234')).toEqual([
      { value: 1234, decimals: 0 },
      { value: 1.234, decimals: 3 },
    ])
  })
})

describe('createFigureVerifier', () => {
  const isGrounded = createFigureVerifier(context)

  it('accepts figures of the episode in any display format', () => {
    expect(isGrounded('Capacité : 7 600 € (7\u202f600,00 €).')).toBe(true)
    expect(isGrounded('Réduire de 1 156 € ; impôt estimé 89 €.')).toBe(true)
    expect(isGrounded('La ligne pèse 9,6 % pour un plafond de 7,0 %.')).toBe(true)
    expect(isGrounded('Décision du 1er octobre 2026, revue le 31 octobre.')).toBe(true)
    expect(isGrounded('Aucun chiffre ici.')).toBe(true)
  })

  it('rejects figures the episode does not contain', () => {
    expect(isGrounded('Investissez 2 500 € par mois.')).toBe(false)
    expect(isGrounded('Probabilité de gain : 47 %.')).toBe(false)
    expect(isGrounded('Projection à 10 ans : 112 000 €.')).toBe(false)
  })

  it('never treats aliases or date parts as figures', () => {
    const isGroundedOnDates = createFigureVerifier({
      ...context,
      episode: { ref: 'decision', decidedAt: '2026-10-08T15:00:00.000Z', asOf: '2026-10-08' },
      recommendations: [],
      withdrawn: [],
      capital: { ...context.capital, financialWealthEur: 0 },
      headline: { verdict: 'HOLD', text: 'Rien à faire.' },
      dataQualityIssues: [],
    })
    // 10 is the month, 8 the day, 15 the hour: none of them is a figure.
    expect(isGroundedOnDates('Rendement de 10 % par an.')).toBe(false)
    expect(isGroundedOnDates('Gagnez 8 %.')).toBe(false)
    expect(isGroundedOnDates('Placez 15 %.')).toBe(false)
    expect(isGroundedOnDates('Décision du 8 oct. 2026.')).toBe(true)
  })

  it('rejects dates the episode does not contain', () => {
    expect(isGrounded('Revoyez-la le 14 février 2027.')).toBe(false)
    expect(isGrounded('Revoyez-la le 2027-02-14.')).toBe(false)
    expect(isGrounded('Prochaine revue le 31 octobre.')).toBe(true)
  })

  it('rejects figures written in words, with magnitudes or in other scripts', () => {
    expect(isGrounded('Investissez cinquante mille euros.')).toBe(false)
    expect(isGrounded('Visez vingt-cinq %.')).toBe(false)
    expect(isGrounded('Placez 3k€ par an.')).toBe(false)
    expect(isGrounded('Un patrimoine de deux millions.')).toBe(false)
    expect(isGrounded('Placez ５０００ €.')).toBe(false)
    expect(isGrounded('Placez ٥٠٠٠ €.')).toBe(false)
    // Full-width digits of an episode figure read as that figure.
    expect(isGrounded('Capacité : ７６００ €.')).toBe(true)
  })
})

describe('verifyDecisionChatAnswer', () => {
  it('rejects unverified figures, links and promises anywhere in the text', () => {
    expect(
      verifyDecisionChatAnswer({ answer: answerWith({ answer: 'Placez 5 000 €.' }), grounding })
    ).toEqual({ ok: false, violations: ['unverified_figure'] })
    expect(
      verifyDecisionChatAnswer({
        answer: answerWith({ caveats: ['Voir https://example.com, rendement garanti.'] }),
        grounding,
      })
    ).toEqual({ ok: false, violations: ['link', 'promise'] })
    expect(verifyDecisionChatAnswer({ answer: answerWith({ answer: '   ' }), grounding })).toEqual({
      ok: false,
      violations: ['empty_answer'],
    })
  })

  it('keeps grounded simulations and known aliases only, mapped back with the engine labels', () => {
    const first = grounding.references.get('R1')
    const result = verifyDecisionChatAnswer({
      answer: answerWith({
        citations: [
          { sourceType: 'recommendation', sourceId: 'decision', label: 'épisode' },
          { sourceType: 'recommendation', sourceId: 'R1', label: 'libellé du modèle' },
          { sourceType: 'recommendation', sourceId: 'demo-2026-10', label: 'id réel deviné' },
          { sourceType: 'recommendation', sourceId: 'unknown', label: 'inconnu' },
        ],
        simulations: [
          { label: 'Excédent', value: '7 600 €' },
          { label: 'Rendement espéré', value: '4,5 % par an' },
          { label: 'Rendement garanti', value: '7 600 €' },
        ],
      }),
      grounding,
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.answer.citations).toEqual([
      { sourceType: 'decision_episode', sourceId: 'demo-2026-10', label: 'Décision du 2026-10-01' },
      { sourceType: 'recommendation', sourceId: first?.sourceId ?? '', label: first?.label ?? '' },
    ])
    expect(result.answer.simulations).toEqual([{ label: 'Excédent', value: '7 600 €' }])
    expect(result.droppedSimulations).toBe(2)
    expect(result.droppedCitations).toBe(2)
  })

  it('sends aliases, never identifiers or account ids, to the model', () => {
    const sent = JSON.stringify(context)
    for (const reference of grounding.references.values()) {
      expect(sent).not.toContain(reference.sourceId)
    }
    expect(sent).not.toContain('demo-crypto')
    expect(sent).toContain('"ref":"R1"')
  })
})
