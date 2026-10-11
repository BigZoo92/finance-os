import { describe, expect, it } from 'bun:test'
import type { ChatGroundedAnswer } from '@finance-os/ai'
import { getDemoInvestmentsView } from '../intelligence/demo-decision'
import {
  createFigureVerifier,
  readFigure,
  toDecisionChatContext,
  verifyDecisionChatAnswer,
} from './decision-chat-grounding'

const context = toDecisionChatContext(getDemoInvestmentsView())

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

  it('never treats identifier digits as figures', () => {
    const isGroundedOnIds = createFigureVerifier({
      ...context,
      episode: { id: '9f3e7c21-4b6d', decidedAt: '2026-10-01T06:00:00.000Z', asOf: '2026-10-01' },
      recommendations: [],
      withdrawn: [],
      capital: { ...context.capital, financialWealthEur: 0 },
      headline: { verdict: 'HOLD', text: 'Rien à faire.' },
      dataQualityIssues: [],
    })
    expect(isGroundedOnIds('Placez 73 € maintenant.')).toBe(false)
  })
})

describe('verifyDecisionChatAnswer', () => {
  it('rejects unverified figures, links and promises anywhere in the text', () => {
    expect(
      verifyDecisionChatAnswer({ answer: answerWith({ answer: 'Placez 5 000 €.' }), context })
    ).toEqual({ ok: false, violations: ['unverified_figure'] })
    expect(
      verifyDecisionChatAnswer({
        answer: answerWith({ caveats: ['Voir https://example.com, rendement garanti.'] }),
        context,
      })
    ).toEqual({ ok: false, violations: ['link', 'promise'] })
    expect(verifyDecisionChatAnswer({ answer: answerWith({ answer: '   ' }), context })).toEqual({
      ok: false,
      violations: ['empty_answer'],
    })
  })

  it('keeps grounded simulations and known citations only, with the engine labels', () => {
    const result = verifyDecisionChatAnswer({
      answer: answerWith({
        citations: [
          { sourceType: 'recommendation', sourceId: 'demo-2026-10', label: 'épisode' },
          { sourceType: 'recommendation', sourceId: 'unknown', label: 'inconnu' },
        ],
        simulations: [
          { label: 'Excédent', value: '7 600 €' },
          { label: 'Rendement espéré', value: '4,5 % par an' },
        ],
      }),
      context,
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.answer.citations).toEqual([
      { sourceType: 'decision_episode', sourceId: 'demo-2026-10', label: 'Décision du 2026-10-01' },
    ])
    expect(result.answer.simulations).toEqual([{ label: 'Excédent', value: '7 600 €' }])
    expect(result.droppedSimulations).toBe(1)
    expect(result.droppedCitations).toBe(1)
  })
})
