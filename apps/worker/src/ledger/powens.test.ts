import { describe, expect, it } from 'bun:test'
import { derivePowensTransactionFields } from '@finance-os/powens'
import { deriveAccountBalance, deriveAccountMetadata } from '../raw-import'
import {
  mapPowensSync,
  type PowensLedgerAccountRow,
  type PowensLedgerTransactionRow,
  powensTransactionSourceKey,
  resolvePowensWrapper,
} from './powens'

const SYNCED_AT = new Date('2026-02-21T07:00:00.000Z')
const FETCHED_AT = new Date('2026-02-21T07:00:05.000Z')

/** A Powens account payload normalized the way `upsertAccounts` does. */
const accountRow = (
  payload: Record<string, unknown>,
  overrides: Partial<PowensLedgerAccountRow> = {}
): PowensLedgerAccountRow => ({
  powensAccountId: String(payload.id),
  powensConnectionId: 'conn-1',
  name: typeof payload.name === 'string' ? payload.name : `Compte ${String(payload.id)}`,
  currency: 'EUR',
  type: typeof payload.type === 'string' ? payload.type : null,
  enabled: true,
  balance: deriveAccountBalance(payload),
  metadata: deriveAccountMetadata(payload),
  updatedAt: SYNCED_AT,
  ...overrides,
})

/** A Powens transaction payload normalized the way `buildTransactionInsert` does. */
const transactionRow = (
  payload: Record<string, unknown>,
  accountId = '5'
): PowensLedgerTransactionRow => {
  const derived = derivePowensTransactionFields(payload)
  if (!derived) throw new Error('fixture must be normalizable')
  return {
    powensTransactionId: payload.id === undefined ? null : String(payload.id),
    powensConnectionId: 'conn-1',
    powensAccountId: accountId,
    bookingDate: derived.bookingDate,
    amount: derived.amount,
    currency: 'EUR',
    label: derived.label,
    labelHash: derived.labelHash,
    category: derived.category,
    availableAt: FETCHED_AT,
  }
}

// packages/powens/src/derived.test.ts fixture.
const SUBSCRIPTION = {
  id: 907,
  id_account: 5,
  date: '2026-02-20',
  rdate: '2026-02-20',
  value: -20.5,
  wording: 'Openai *chatgpt Subscr',
}

describe('resolvePowensWrapper', () => {
  it.each([
    [{ type: 'checking', name: 'Compte courant' }, 'CURRENT'],
    [{ type: 'joint', name: 'Compte joint' }, 'CURRENT'],
    [{ type: 'savings', name: 'LIVRET A' }, 'LIVRET_A'],
    [{ type: 'savings', name: 'Livret-A Particuliers' }, 'LIVRET_A'],
    [{ type: 'savings', name: 'Livret Dév. Durable et Solidaire' }, 'LDDS'],
    [{ type: 'savings', name: 'LDDS' }, 'LDDS'],
    [{ type: 'savings', name: "Livret d'Épargne Populaire" }, 'LEP'],
    [{ type: 'savings', name: 'Mon épargne', originalName: 'LEP' }, 'LEP'],
    [{ type: 'savings', name: 'Livret Avenir' }, 'SAVINGS_OTHER'],
    [{ type: 'savings', name: 'PEL' }, 'SAVINGS_OTHER'],
    [{ type: 'deposit', name: 'Compte à terme' }, 'SAVINGS_OTHER'],
    [{ type: 'market', name: 'Compte titres' }, 'CTO'],
    [{ type: 'pea', name: 'PEA' }, 'PEA'],
    [{ type: 'pea', name: 'PEA-PME' }, 'PEA_PME'],
    [{ type: 'lifeinsurance', name: 'Assurance vie' }, 'ASSURANCE_VIE'],
    [{ type: 'per', name: 'PER individuel' }, 'PER'],
    [{ type: 'Assurance-vie', name: 'Contrat' }, 'ASSURANCE_VIE'],
    [{ type: 'perp', name: 'PERP' }, 'OTHER'],
    [{ type: 'loan', name: 'Prêt immo' }, 'OTHER'],
    [{ type: 'card', name: 'Carte' }, 'OTHER'],
    [{ type: 'unknown', name: 'LIVRET A' }, 'OTHER'],
    [{ type: null, name: 'LIVRET A' }, 'OTHER'],
    [{ type: 'constructor', name: 'x' }, 'OTHER'],
  ] as const)('%o -> %s', (input, wrapper) => {
    expect(resolvePowensWrapper(input)).toBe(wrapper)
  })
})

describe('mapPowensSync', () => {
  it('maps accounts, a cash snapshot per enabled account and transactions', () => {
    const batch = mapPowensSync({
      institution: 'Banque Exemple',
      accounts: [
        accountRow({ id: 5, name: 'Compte Courant', type: 'checking', balance: 1250.4 }),
        accountRow({
          id: 6,
          name: 'Mon livret',
          type: 'savings',
          original_name: 'LIVRET A',
          balance: { value: '9800.00' },
        }),
      ],
      transactions: [
        transactionRow(SUBSCRIPTION),
        transactionRow({ id: 908, date: '2026-02-19', value: 2400, wording: 'VIR SALAIRE' }),
      ],
    })

    expect(batch.accounts).toEqual([
      {
        id: 'powens:5',
        wrapper: 'CURRENT',
        displayName: 'Compte Courant',
        currency: 'EUR',
        source: 'powens',
        sourceRef: '5',
        institution: 'Banque Exemple',
        metadata: { powensConnectionId: 'conn-1', powensAccountType: 'checking', enabled: true },
      },
      expect.objectContaining({ id: 'powens:6', wrapper: 'LIVRET_A' }),
    ])
    expect(batch.snapshots).toEqual([
      {
        accountId: 'powens:5',
        observedAt: SYNCED_AT,
        availableAt: SYNCED_AT,
        isComplete: true,
        includesCash: true,
        lines: [
          {
            instrument: { kind: 'cash', name: 'EUR cash', currency: 'EUR', source: 'powens' },
            quantity: '1250.4',
            marketValue: '1250.4',
            marketValueCurrency: 'EUR',
          },
        ],
      },
      expect.objectContaining({
        accountId: 'powens:6',
        lines: [expect.objectContaining({ quantity: '9800' })],
      }),
    ])
    expect(batch.transactions).toEqual([
      {
        sourceKey: 'powens:conn-1:907',
        accountId: 'powens:5',
        kind: 'BANK_EXPENSE',
        grossAmount: '-20.5',
        currency: 'EUR',
        occurredAt: new Date('2026-02-20T00:00:00.000Z'),
        availableAt: FETCHED_AT,
        label: 'Openai *chatgpt Subscr',
        // derivePowensTransactionCategory's 'Unknown' placeholder is not a category.
        category: null,
        externalId: '907',
      },
      expect.objectContaining({
        sourceKey: 'powens:conn-1:908',
        kind: 'BANK_INCOME',
        grossAmount: '2400',
      }),
    ])
    expect(batch.skipped).toEqual({})
  })

  it('never invents a balance observation', () => {
    const batch = mapPowensSync({
      institution: null,
      accounts: [
        accountRow({ id: 7, type: 'checking', balance: 10 }, { enabled: false }),
        accountRow({ id: 8, type: 'checking' }),
      ],
      transactions: [],
    })
    expect(batch.accounts.map(account => account.id)).toEqual(['powens:7', 'powens:8'])
    expect(batch.snapshots).toEqual([])
    expect(batch.skipped).toEqual({
      powensDisabledAccountBalance: 1,
      powensAccountWithoutBalance: 1,
    })
  })

  it('records an empty complete snapshot for a zero balance and an overdraft as negative cash', () => {
    const batch = mapPowensSync({
      institution: null,
      accounts: [
        accountRow({ id: 9, type: 'checking', balance: 0 }),
        accountRow({ id: 10, type: 'checking', balance: '-42.10' }),
      ],
      transactions: [],
    })
    expect(batch.snapshots.map(snapshot => snapshot.lines.map(line => line.quantity))).toEqual([
      [],
      ['-42.1'],
    ])
  })

  it('uses the legacy fallback identity without a Powens id and keeps the last duplicate', () => {
    const withoutId = transactionRow({ date: '2026-02-18', value: -5, wording: 'CB BOULANGERIE' })
    const first = transactionRow(SUBSCRIPTION)
    const corrected = { ...transactionRow(SUBSCRIPTION), label: 'OpenAI ChatGPT' }
    const zero = transactionRow({ id: 909, date: '2026-02-18', value: 0, wording: 'INFO' })

    const batch = mapPowensSync({
      institution: null,
      accounts: [],
      transactions: [withoutId, first, corrected, zero],
    })

    expect(powensTransactionSourceKey(withoutId)).toBe(
      `powens:conn-1:fallback:5:2026-02-18:-5:${withoutId.labelHash}`
    )
    expect(batch.transactions.map(draft => [draft.sourceKey, draft.kind, draft.label])).toEqual([
      [powensTransactionSourceKey(withoutId), 'BANK_EXPENSE', 'CB BOULANGERIE'],
      ['powens:conn-1:907', 'BANK_EXPENSE', 'OpenAI ChatGPT'],
      ['powens:conn-1:909', 'OTHER', 'INFO'],
    ])
  })

  it('skips rows that cannot become a fact', () => {
    const batch = mapPowensSync({
      institution: null,
      accounts: [],
      transactions: [
        { ...transactionRow(SUBSCRIPTION), amount: 'abc' },
        { ...transactionRow(SUBSCRIPTION), bookingDate: '20/02/2026' },
      ],
    })
    expect(batch.transactions).toEqual([])
    expect(batch.skipped).toEqual({
      powensTransactionWithoutAmount: 1,
      powensTransactionWithoutBookingDate: 1,
    })
  })
})
