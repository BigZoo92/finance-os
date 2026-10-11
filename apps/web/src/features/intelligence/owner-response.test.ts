import { describe, expect, it } from 'vitest'
import { buildOwnerResponseBody, emptyOwnerResponseDraft } from './owner-response'

describe('buildOwnerResponseBody', () => {
  it('sends only the response when nothing else is given', () => {
    expect(
      buildOwnerResponseBody(emptyOwnerResponseDraft('acknowledged'), { tradeFields: true })
    ).toEqual({ ok: true, body: { response: 'acknowledged' } })
  })

  it('sends the execution details of a trade, reading French decimals', () => {
    const result = buildOwnerResponseBody(
      {
        ...emptyOwnerResponseDraft('executed'),
        executedOn: '2026-10-03',
        quantity: '10,5',
        unitPriceEur: '1 156,40',
        amountEur: '',
        note: '  Exécuté en deux fois  ',
      },
      { tradeFields: true }
    )

    expect(result).toEqual({
      ok: true,
      body: {
        response: 'executed',
        executedAt: '2026-10-03T12:00:00.000Z',
        quantity: 10.5,
        unitPriceEur: 1156.4,
        note: 'Exécuté en deux fois',
      },
    })
  })

  it('drops trade fields for an action that moves no money', () => {
    const result = buildOwnerResponseBody(
      { ...emptyOwnerResponseDraft('executed'), quantity: '3', executedOn: '2026-10-03' },
      { tradeFields: false }
    )

    expect(result).toEqual({
      ok: true,
      body: { response: 'executed', executedAt: '2026-10-03T12:00:00.000Z' },
    })
  })

  it('keeps the reason only for a recommendation that was not followed', () => {
    expect(
      buildOwnerResponseBody(
        { ...emptyOwnerResponseDraft('not_followed'), reasonCode: 'liquidity', quantity: '4' },
        { tradeFields: true }
      )
    ).toEqual({ ok: true, body: { response: 'not_followed', reasonCode: 'liquidity' } })
    expect(
      buildOwnerResponseBody(
        { ...emptyOwnerResponseDraft('modified'), reasonCode: 'other' },
        { tradeFields: true }
      )
    ).toEqual({ ok: true, body: { response: 'modified' } })
  })

  it('rejects a non-positive or unreadable figure with a field message', () => {
    expect(
      buildOwnerResponseBody(
        { ...emptyOwnerResponseDraft('executed'), quantity: '-2' },
        { tradeFields: true }
      )
    ).toEqual({ ok: false, message: 'La quantité doit être un nombre positif.' })
    expect(
      buildOwnerResponseBody(
        { ...emptyOwnerResponseDraft('modified'), amountEur: 'douze' },
        { tradeFields: true }
      )
    ).toEqual({ ok: false, message: 'Le montant doit être un nombre positif.' })
  })

  it('rejects a note over the contract limit', () => {
    expect(
      buildOwnerResponseBody(
        { ...emptyOwnerResponseDraft('acknowledged'), note: 'x'.repeat(481) },
        { tradeFields: true }
      )
    ).toEqual({ ok: false, message: 'La note est limitée à 480 caractères.' })
  })
})
