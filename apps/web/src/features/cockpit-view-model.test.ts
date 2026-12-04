import { describe, expect, it } from 'vitest'
import { buildCockpitViewModel } from './cockpit-view-model'
import { getDemoDashboardSummary } from './demo-data'

describe('buildCockpitViewModel', () => {
  it('prefers the canonical valuation total over the legacy aggregate', () => {
    const summary = getDemoDashboardSummary('30d')
    summary.totals.balance = 999_999
    if (!summary.valuation) throw new Error('Demo valuation is required')
    summary.valuation = { ...summary.valuation, totalValueBase: 67_070.44 }

    expect(buildCockpitViewModel(summary).totalWealth).toBe(67_070.44)
  })

  it('does not turn an unavailable canonical total into zero', () => {
    const summary = getDemoDashboardSummary('30d')
    if (!summary.valuation) throw new Error('Demo valuation is required')
    summary.valuation = { ...summary.valuation, totalValueBase: null }

    expect(buildCockpitViewModel(summary).totalWealth).toBeNull()
    expect(buildCockpitViewModel(undefined).totalWealth).toBeNull()
  })

  it('preserves a real zero for available cash', () => {
    const summary = getDemoDashboardSummary('30d')
    summary.assets = summary.assets
      .filter(asset => asset.type === 'cash')
      .map(asset => ({ ...asset, valuation: 0, valueBase: 0 }))

    const available = buildCockpitViewModel(summary).breakdowns.find(
      breakdown => breakdown.key === 'available'
    )
    expect(available?.value).toBe(0)
  })

  it('keeps mixed-currency liquidity unavailable without base valuation', () => {
    const summary = getDemoDashboardSummary('30d')
    summary.assets = summary.assets
      .filter(asset => asset.type === 'cash')
      .map(asset => ({ ...asset, currency: 'USD', valueBase: null }))

    const available = buildCockpitViewModel(summary).breakdowns.find(
      breakdown => breakdown.key === 'available'
    )
    expect(available?.value).toBeNull()
  })
})

describe('buildCockpitViewModel wealth groups', () => {
  type Summary = ReturnType<typeof getDemoDashboardSummary>
  type Account = Summary['accounts'][number]
  type Asset = Summary['assets'][number]

  const ownerAccounts: Array<[id: string, name: string, type: string]> = [
    ['gmo', 'GMO', 'lifeinsurance'],
    ['livret-a', 'Livret A', 'savings'],
    ['livret-jeune', 'Livret Jeune', 'savings'],
    ['courant-1', 'Compte courant', 'checking'],
    ['courant-2', 'Compte joint', 'checking'],
    ['courant-3', 'Compte pro', 'checking'],
    ['pea', 'Trade Republic PEA', 'pea'],
    ['market', 'Trade Republic Portfolio', 'market'],
  ]

  const buildSummary = (): Summary => {
    const summary = getDemoDashboardSummary('30d')
    const template = summary.assets.find(asset => asset.type === 'cash')
    if (!template) throw new Error('Demo cash asset is required')
    const manualAssets = summary.assets.filter(asset => asset.type === 'manual')
    summary.accounts = ownerAccounts.map(([id, name, type]): Account => ({
      powensAccountId: id,
      powensConnectionId: 'conn',
      name,
      currency: 'EUR',
      type,
      metadata: null,
      enabled: true,
      balance: 100,
    }))
    summary.assets = [
      ...ownerAccounts.map(([id, name, type], index): Asset => ({
        ...template,
        assetId: 100 + index,
        // GMO is still persisted as cash by the former worker mapping.
        type: type === 'pea' || type === 'market' ? 'investment' : 'cash',
        powensAccountId: id,
        powensConnectionId: 'conn',
        providerInstitutionName: null,
        name,
        currency: 'EUR',
        valuation: 100,
        valueBase: 100,
      })),
      ...manualAssets,
    ]
    return summary
  }

  const groupOf = (summary: Summary, key: string) =>
    buildCockpitViewModel(summary).breakdowns.find(breakdown => breakdown.key === key)

  const labelsOf = (summary: Summary, key: string) =>
    groupOf(summary, key)?.items.map(item => item.label)

  it('keeps only current accounts available and files life insurance as an investment', () => {
    const summary = buildSummary()

    expect(labelsOf(summary, 'available')).toEqual(['Compte courant', 'Compte joint', 'Compte pro'])
    expect(labelsOf(summary, 'savings')).toEqual(['Livret A', 'Livret Jeune'])
    expect(labelsOf(summary, 'investments')).toEqual([
      'GMO',
      'Trade Republic PEA',
      'Trade Republic Portfolio',
    ])
    expect(labelsOf(summary, 'manual')).toEqual(['Or familial'])
    expect(groupOf(summary, 'available')?.value).toBe(300)
    expect(groupOf(summary, 'investments')?.value).toBe(300)
  })

  it('groups accounts without an asset mirror the same way', () => {
    const summary = buildSummary()
    summary.assets = summary.assets.filter(asset => asset.type === 'manual')

    expect(labelsOf(summary, 'available')).toEqual(['Compte courant', 'Compte joint', 'Compte pro'])
    expect(labelsOf(summary, 'savings')).toEqual(['Livret A', 'Livret Jeune'])
    expect(labelsOf(summary, 'investments')).toEqual([
      'GMO',
      'Trade Republic PEA',
      'Trade Republic Portfolio',
    ])
  })
})
