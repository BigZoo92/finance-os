import type { DashboardSummaryResponse } from '../dashboard-types'

type DashboardAsset = DashboardSummaryResponse['assets'][number]

export type PowensInvestmentAsset = DashboardAsset & {
  provider: 'powens'
}

export const getUnpositionedPowensInvestmentAssets = ({
  assets,
  positions,
}: {
  assets: DashboardSummaryResponse['assets']
  positions: DashboardSummaryResponse['positions']
}): PowensInvestmentAsset[] => {
  const positionedAssetIds = new Set(
    positions
      .filter(position => position.enabled && position.assetId !== null)
      .map(position => position.assetId)
  )

  return assets.filter(
    (asset): asset is PowensInvestmentAsset =>
      asset.enabled &&
      asset.type === 'investment' &&
      asset.provider === 'powens' &&
      !positionedAssetIds.has(asset.assetId)
  )
}

type DashboardPosition = DashboardSummaryResponse['positions'][number]

const ASSET_CLASSES = new Set(['cash', 'equity', 'etf', 'fund', 'bond', 'unknown'])

/** ISIN the worker stored on a mirrored Powens line, when the provider sent one. */
export const getPositionIsin = (position: Pick<DashboardPosition, 'metadata'>) => {
  const isin = position.metadata?.isin
  return typeof isin === 'string' && isin.length > 0 ? isin : null
}

/** Asset class the worker stored on a mirrored Powens line, `unknown` otherwise. */
export const getPositionAssetClass = (
  position: Pick<DashboardPosition, 'metadata'>
): 'cash' | 'equity' | 'etf' | 'fund' | 'bond' | 'unknown' => {
  const assetClass = position.metadata?.assetClass
  return typeof assetClass === 'string' && ASSET_CLASSES.has(assetClass)
    ? (assetClass as 'cash' | 'equity' | 'etf' | 'fund' | 'bond' | 'unknown')
    : 'unknown'
}

/** Open lines bridged to an account asset (Powens investment lines), by asset id. */
export const groupBridgedPositionsByAssetId = (positions: readonly DashboardPosition[]) => {
  const lines = new Map<number, DashboardPosition[]>()
  for (const position of positions) {
    if (!position.enabled || position.assetId === null) continue
    const existing = lines.get(position.assetId)
    if (existing) existing.push(position)
    else lines.set(position.assetId, [position])
  }
  return lines
}

/** Sum of the known valuations only; an unvalued asset contributes nothing, not 0. */
export const sumPowensInvestmentAssetValuations = (assets: PowensInvestmentAsset[]) =>
  assets.reduce((sum, asset) => {
    if (asset.valuation === null || !Number.isFinite(asset.valuation)) {
      return sum
    }

    return sum + asset.valuation
  }, 0)
