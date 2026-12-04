import { describe, expect, it } from 'bun:test'
import type { PowensAccountInvestmentsResult } from '@finance-os/powens'
import {
  buildPowensInvestmentPositionRows,
  fetchPowensAccountInvestments,
} from './powens-investments-sync'

const NOW = new Date('2026-03-02T07:00:10.000Z')
const FETCHED_AT = new Date('2026-03-02T07:00:09.000Z')

const account = (id: string, type: string, name: string, balance: string | null = '1000') => ({
  powensAccountId: id,
  name,
  currency: 'eur',
  type,
  enabled: true,
  balance,
  metadata: null,
})

describe('fetchPowensAccountInvestments', () => {
  it('reads investment accounts only and keeps failures as results', async () => {
    const requested: string[] = []
    const failures: unknown[] = []
    let calls = 0
    const results = await fetchPowensAccountInvestments({
      accounts: [
        account('1', 'checking', 'Courant'),
        account('2', 'pea', 'PEA'),
        account('3', 'lifeinsurance', 'Assurance vie'),
        { ...account('4', 'market', 'CTO'), enabled: false },
        account('5', 'market', 'CTO'),
      ],
      listAccountInvestments: async (accountId): Promise<PowensAccountInvestmentsResult> => {
        requested.push(accountId)
        if (accountId === '3') return { ok: false, reason: 'http_error', statusCode: 500 }
        if (accountId === '5') throw new Error('unexpected')
        return { ok: true, investments: [] }
      },
      beforeCall: async () => {
        calls += 1
      },
      onFailure: failure => failures.push(failure),
    })
    expect(requested).toEqual(['2', '3', '5'])
    expect(calls).toBe(3)
    expect([...results.entries()].map(([id, result]) => [id, result.ok])).toEqual([
      ['2', true],
      ['3', false],
      ['5', false],
    ])
    expect(failures).toEqual([
      { reason: 'http_error', statusCode: 500 },
      { reason: 'network_error', statusCode: null },
    ])
  })
})

describe('buildPowensInvestmentPositionRows', () => {
  it('mirrors the lines and the cash remainder bridged to the account asset', () => {
    const rows = buildPowensInvestmentPositionRows({
      connectionId: 'conn-1',
      account: account('21', 'pea', 'PEA', '5230.5'),
      assetId: 77,
      fetched: {
        ok: true,
        fetchedAt: FETCHED_AT,
        investments: [
          {
            id: 301,
            label: 'AMUNDI MSCI WORLD',
            code: 'LU1681043599',
            code_type: 'ISIN',
            quantity: 9,
            unitvalue: 552.3,
            valuation: 4970.7,
            vdate: '2026-02-27',
          },
        ],
      },
      now: NOW,
    })
    expect(rows).toEqual([
      expect.objectContaining({
        positionKey: 'powens:conn-1:21:LU1681043599',
        assetId: 77,
        provider: 'powens',
        powensAccountId: '21',
        providerPositionId: '301',
        name: 'AMUNDI MSCI WORLD',
        currency: 'EUR',
        quantity: '9',
        currentValue: '4970.7',
        costBasis: null,
        valuedAt: new Date('2026-02-27T00:00:00.000Z'),
        lastSyncedAt: FETCHED_AT,
        metadata: { isin: 'LU1681043599', instrumentKind: 'etf', assetClass: 'etf' },
      }),
      expect.objectContaining({
        positionKey: 'powens:conn-1:21:cash',
        name: 'Liquidités',
        currentValue: '259.8',
        metadata: { isin: null, instrumentKind: 'cash', assetClass: 'cash' },
      }),
    ])
  })

  it('mirrors nothing for a failed or empty read', () => {
    const base = {
      connectionId: 'conn-1',
      account: account('23', 'market', 'CTO'),
      assetId: 78,
      now: NOW,
    }
    expect(
      buildPowensInvestmentPositionRows({
        ...base,
        fetched: { ok: false, fetchedAt: FETCHED_AT, reason: 'http_error' },
      })
    ).toEqual([])
    expect(
      buildPowensInvestmentPositionRows({
        ...base,
        fetched: { ok: true, fetchedAt: FETCHED_AT, investments: [] },
      })
    ).toEqual([])
  })
})
