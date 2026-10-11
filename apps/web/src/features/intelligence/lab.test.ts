import { describe, expect, it } from 'vitest'
import { ApiRequestError } from '@/lib/api'
import {
  buildHypothesisBody,
  buildResolutionBody,
  buildThesisBody,
  emptyHypothesisDraft,
  emptyThesisDraft,
  isResolvable,
  type LabHypothesis,
  labMutationErrorMessage,
  linesOf,
} from './lab'

const hypothesis = (overrides: Partial<LabHypothesis> = {}): LabHypothesis => ({
  hypothesisId: 'h1',
  version: 1,
  title: 'Taux du livret',
  statement: 'Le taux baisse à la prochaine révision.',
  falsification: 'Le taux publié est égal ou supérieur.',
  status: 'testing',
  probability: 0.7,
  resolvesOn: '2026-10-11',
  outcome: null,
  brier: null,
  ...overrides,
})

describe('isResolvable', () => {
  it('offers a resolution from its date on, once, and never before the client knows the day', () => {
    expect(isResolvable(hypothesis(), '2026-10-11')).toBe(true)
    expect(isResolvable(hypothesis(), '2026-12-01')).toBe(true)
    expect(isResolvable(hypothesis(), '2026-10-10')).toBe(false)
    expect(isResolvable(hypothesis(), null)).toBe(false)
    expect(isResolvable(hypothesis({ outcome: true, status: 'supported' }), '2026-12-01')).toBe(
      false
    )
    expect(isResolvable(hypothesis({ status: 'abandoned' }), '2026-12-01')).toBe(false)
    expect(isResolvable(hypothesis({ resolvesOn: null }), '2026-12-01')).toBe(false)
  })
})

describe('buildHypothesisBody', () => {
  const filled = {
    title: '  Taux du livret ',
    statement: 'Le taux baisse à la prochaine révision.',
    falsification: 'Le taux publié est égal ou supérieur.',
    probabilityPct: '33,3',
    resolvesOn: '2027-02-01',
    resolutionCriterion: 'Taux publié au Journal officiel.',
  }

  it('reports every invalid field of an empty draft and sends nothing', () => {
    const result = buildHypothesisBody(emptyHypothesisDraft(), { today: '2026-10-11' })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(Object.keys(result.errors).sort()).toEqual([
      'falsification',
      'probability',
      'resolutionCriterion',
      'resolvesOn',
      'statement',
      'title',
    ])
  })

  it('turns the percentage into a probability and trims the texts', () => {
    expect(buildHypothesisBody(filled, { today: '2026-10-11' })).toEqual({
      ok: true,
      body: {
        title: 'Taux du livret',
        statement: 'Le taux baisse à la prochaine révision.',
        falsification: 'Le taux publié est égal ou supérieur.',
        probability: 0.333,
        resolvesOn: '2027-02-01',
        resolutionCriterion: 'Taux publié au Journal officiel.',
      },
    })
  })

  it('refuses a probability of 100 % and a date already past', () => {
    const result = buildHypothesisBody(
      { ...filled, probabilityPct: '100', resolvesOn: '2026-10-10' },
      { today: '2026-10-11' }
    )
    expect(result).toEqual({
      ok: false,
      errors: {
        probability: 'La probabilité est comprise entre 1 et 99 %.',
        resolvesOn: 'Choisissez une date de résolution à venir.',
      },
    })
  })
})

describe('buildResolutionBody', () => {
  it('requires the outcome and the evidence', () => {
    expect(buildResolutionBody({ occurred: '', evidence: ' ' })).toEqual({
      ok: false,
      errors: {
        occurred: 'Indiquez si l’énoncé s’est réalisé.',
        evidence: 'Citez la preuve (3 à 1 000 caractères).',
      },
    })
    expect(buildResolutionBody({ occurred: 'no', evidence: ' Publié le 1er février. ' })).toEqual({
      ok: true,
      body: { occurred: false, evidence: 'Publié le 1er février.' },
    })
  })
})

describe('buildThesisBody', () => {
  it('reads one item per line and drops empty catalyst rows', () => {
    const result = buildThesisBody({
      ...emptyThesisDraft(),
      subject: 'Plateformes',
      claim: 'Les frais de conversion baissent d’ici un an.',
      assumptions: 'Les autorisations continuent.\n\n  ',
      invalidation: 'Moins de trois plateformes autorisées.\nLes frais montent.',
      evidenceFor: 'Deux autorisations ce trimestre.',
      catalysts: [
        { key: 1, date: '2026-12-31', label: ' Fin de la période transitoire ' },
        { key: 2, date: '', label: '' },
      ],
      reviewBy: '2027-01-15',
    })
    expect(result).toEqual({
      ok: true,
      body: {
        claim: 'Les frais de conversion baissent d’ici un an.',
        subject: 'Plateformes',
        assumptions: ['Les autorisations continuent.'],
        invalidation: ['Moins de trois plateformes autorisées.', 'Les frais montent.'],
        catalysts: [{ date: '2026-12-31', label: 'Fin de la période transitoire' }],
        evidenceFor: ['Deux autorisations ce trimestre.'],
        evidenceAgainst: [],
        reviewBy: '2027-01-15',
      },
    })
  })

  it('requires at least one assumption and one invalidation, and a dated catalyst', () => {
    const result = buildThesisBody({
      ...emptyThesisDraft(),
      subject: 'Plateformes',
      claim: 'Les frais de conversion baissent d’ici un an.',
      catalysts: [{ key: 1, date: '', label: 'Sans date' }],
      reviewBy: '2027-01-15',
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(Object.keys(result.errors).sort()).toEqual(['assumptions', 'catalysts', 'invalidation'])
  })

  it('splits lines without keeping blanks', () => {
    expect(linesOf(' a \n\n b\n')).toEqual(['a', 'b'])
  })
})

describe('labMutationErrorMessage', () => {
  const refusal = (status: number, code?: string) =>
    new ApiRequestError({
      message: 'x',
      status,
      url: 'http://api-internal:3001/x',
      path: '/x',
      ...(code ? { code } : {}),
    })

  it('names the 409 refusals and never exposes the API details', () => {
    expect(labMutationErrorMessage(refusal(409, 'TOO_EARLY'))).toBe(
      'Trop tôt : la date de résolution n’est pas encore arrivée.'
    )
    expect(labMutationErrorMessage(refusal(409, 'ALREADY_RESOLVED'))).toBe(
      'Cette hypothèse est déjà résolue.'
    )
    expect(labMutationErrorMessage(refusal(404, 'NOT_FOUND'))).toBe(
      'Hypothèse introuvable. Actualisez la page.'
    )
    expect(labMutationErrorMessage(refusal(500))).not.toMatch(/api-internal/)
  })
})
