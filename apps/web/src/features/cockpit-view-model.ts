import { resolvePowensWealthGroup } from '@finance-os/finance-engine/accounts'
import type { DashboardSummaryResponse } from './dashboard-types'

type CockpitBreakdownKey = 'available' | 'savings' | 'investments' | 'manual'

export type CockpitBreakdownItem = {
  id: string
  label: string
  detail: string | null
  value: number | null
}

export type CockpitBreakdown = {
  key: CockpitBreakdownKey
  label: string
  value: number | null
  items: CockpitBreakdownItem[]
}

export type CockpitViewModel = {
  totalWealth: number | null
  coveragePercent: number | null
  unknownValueCount: number
  valuationAsOf: string | null
  valuationState: 'derived' | 'estimated' | 'stale' | 'unresolved' | 'unavailable'
  breakdowns: CockpitBreakdown[]
}

const sumKnown = (items: CockpitBreakdownItem[]): number | null => {
  if (items.length === 0 || items.some(item => item.value === null)) return null
  return items.reduce((sum, item) => sum + (item.value ?? 0), 0)
}

const assetValueInBaseCurrency = (
  asset: DashboardSummaryResponse['assets'][number]
): number | null => {
  if (asset.valueBase !== undefined) return asset.valueBase
  return asset.currency === 'EUR' ? asset.valuation : null
}

const accountValueInBaseCurrency = (
  account: DashboardSummaryResponse['accounts'][number]
): number | null => (account.currency === 'EUR' ? account.balance : null)

type SummaryAccount = DashboardSummaryResponse['accounts'][number]
type WealthGroup = 'available' | 'savings' | 'investments'

const accountOriginalName = (account: SummaryAccount): string | null => {
  const value = account.metadata?.originalName
  return typeof value === 'string' && value.length > 0 ? value : null
}

/** Powens type refined by the account names, as the ledger wrapper mapping does. */
const accountWealthGroup = (account: SummaryAccount): WealthGroup =>
  resolvePowensWealthGroup({
    type: account.type,
    name: account.name,
    originalName: accountOriginalName(account),
  })

export const buildCockpitViewModel = (
  summary: DashboardSummaryResponse | null | undefined
): CockpitViewModel => {
  const accounts = summary?.accounts.filter(account => account.enabled) ?? []
  const accountById = new Map(accounts.map(account => [account.powensAccountId, account]))
  const allAssets = summary?.assets ?? []
  const assets = allAssets.filter(asset => asset.enabled)
  const mirroredAccountIds = new Set(
    allAssets.flatMap(asset => (asset.powensAccountId ? [asset.powensAccountId] : []))
  )

  const groups: Record<WealthGroup, CockpitBreakdownItem[]> = {
    available: [],
    savings: [],
    investments: [],
  }

  // Provider assets: the account type decides the group, so a life insurance
  // persisted as cash by an older sync is still shown as an investment.
  for (const asset of assets) {
    if (asset.type === 'manual') continue
    const account = asset.powensAccountId ? accountById.get(asset.powensAccountId) : undefined
    const group: WealthGroup = account
      ? accountWealthGroup(account)
      : asset.type === 'investment'
        ? 'investments'
        : 'available'
    groups[group].push(
      group === 'investments'
        ? {
            id: `asset-${asset.assetId}`,
            label: asset.name,
            detail: asset.providerInstitutionName,
            value: assetValueInBaseCurrency(asset),
          }
        : {
            id: `asset-${asset.assetId}`,
            label: asset.providerInstitutionName ?? asset.name,
            detail: account?.name ?? asset.name,
            value: assetValueInBaseCurrency(asset),
          }
    )
  }

  // Accounts without an asset mirror (summaries without provider assets).
  for (const account of accounts) {
    if (mirroredAccountIds.has(account.powensAccountId)) continue
    groups[accountWealthGroup(account)].push({
      id: `account-${account.powensAccountId}`,
      label: account.name,
      detail: account.type,
      value: accountValueInBaseCurrency(account),
    })
  }

  const availableItems = groups.available
  const savingsItems = groups.savings
  const investmentItems = groups.investments
  const manualItems = assets
    .filter(asset => asset.type === 'manual')
    .map((asset): CockpitBreakdownItem => ({
      id: `asset-${asset.assetId}`,
      label: asset.name,
      detail: 'Actif manuel',
      value: assetValueInBaseCurrency(asset),
    }))

  const valuation = summary?.valuation ?? null
  const valuationState: CockpitViewModel['valuationState'] = !valuation
    ? 'unavailable'
    : valuation.statusCounts.stale > 0
      ? 'stale'
      : valuation.statusCounts.unresolved > 0 || valuation.statusCounts.unavailable > 0
        ? 'unresolved'
        : valuation.statusCounts.estimated > 0
          ? 'estimated'
          : 'derived'

  const breakdowns: CockpitBreakdown[] = [
    {
      key: 'available',
      label: 'Disponible',
      value: sumKnown(availableItems),
      items: availableItems,
    },
    { key: 'savings', label: 'Épargne', value: sumKnown(savingsItems), items: savingsItems },
    {
      key: 'investments',
      label: 'Investissements',
      value: sumKnown(investmentItems),
      items: investmentItems,
    },
    { key: 'manual', label: 'Autres actifs', value: sumKnown(manualItems), items: manualItems },
  ]

  return {
    totalWealth: valuation?.totalValueBase ?? null,
    coveragePercent: valuation?.coveragePercent ?? null,
    unknownValueCount: valuation?.unknownValueCount ?? 0,
    valuationAsOf: valuation?.asOf ?? null,
    valuationState,
    breakdowns,
  }
}
