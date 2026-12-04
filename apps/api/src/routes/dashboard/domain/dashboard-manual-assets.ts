import {
  type DashboardManualAssetLedgerSync,
  type DashboardManualAssetLedgerWrapper,
  dashboardManualAssetLedgerWrapperSchema,
} from '@finance-os/api-contract/dashboard'
import type {
  DashboardManualAssetPersistenceInput,
  DashboardManualAssetResponse,
  DashboardManualAssetsResponse,
  DashboardManualAssetWriteInput,
  DashboardReadRepository,
  ManualAssetRow,
} from '../types'
import { type ManualAssetLedgerDeps, mirrorManualAssetToLedger } from './manual-asset-ledger'

// A missing or malformed persisted valuation is unknown, never 0.
const toMoneyOrNull = (value: string | number | null | undefined): number | null => {
  const parsed =
    typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN
  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : null
}

const toIsoString = (value: Date | null) => value?.toISOString() ?? null

const readMetadataString = (metadata: Record<string, unknown> | null, key: string) => {
  const value = metadata?.[key]
  return typeof value === 'string' && value.trim().length > 0 ? value : null
}

/** The stored advisor wrapper; anything unknown reads as "not shared". */
export const readManualAssetLedgerWrapper = (
  metadata: Record<string, unknown> | null
): DashboardManualAssetLedgerWrapper | null => {
  const parsed = dashboardManualAssetLedgerWrapperSchema.safeParse(metadata?.ledgerWrapper)
  return parsed.success ? parsed.data : null
}

const toManualAssetResponse = (row: ManualAssetRow): DashboardManualAssetResponse => ({
  assetId: row.assetId,
  type: row.assetType,
  origin: row.origin,
  source: row.source,
  name: row.name,
  currency: row.currency,
  valuation: toMoneyOrNull(row.valuation),
  valuationAsOf: toIsoString(row.valuationAsOf),
  enabled: row.enabled,
  note: readMetadataString(row.metadata, 'note'),
  category: readMetadataString(row.metadata, 'category'),
  ledgerWrapper: readManualAssetLedgerWrapper(row.metadata),
  metadata: row.metadata,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
})

const toPersistenceInput = (
  input: DashboardManualAssetWriteInput
): DashboardManualAssetPersistenceInput => ({
  assetType: input.assetType,
  name: input.name,
  currency: input.currency.trim().toUpperCase(),
  valuation: input.valuation.toFixed(2),
  valuationAsOf: input.valuationAsOf ? new Date(input.valuationAsOf) : null,
  note: input.note,
  category: input.category,
  enabled: input.enabled,
  ...(input.ledgerWrapper !== undefined ? { ledgerWrapper: input.ledgerWrapper } : {}),
})

const toLedgerSource = (row: ManualAssetRow) => ({
  assetId: row.assetId,
  name: row.name,
  currency: row.currency,
  valuation: row.valuation,
  valuationAsOf: row.valuationAsOf,
  enabled: row.enabled,
  ledgerWrapper: readManualAssetLedgerWrapper(row.metadata),
})

/**
 * Manual asset CRUD. With `ledger` (admin runtime), every write is mirrored
 * to the advisor ledger, fail-soft: the asset write stands if the mirror fails.
 */
export const createDashboardManualAssetUseCases = ({
  repository,
  ledger,
}: {
  repository: DashboardReadRepository
  ledger?: ManualAssetLedgerDeps
}) => {
  const mirror = async (
    assetId: number,
    row: ManualAssetRow | null,
    requestId: string | undefined
  ): Promise<DashboardManualAssetLedgerSync | null> =>
    ledger
      ? mirrorManualAssetToLedger(ledger, {
          assetId,
          asset: row ? toLedgerSource(row) : null,
          ...(requestId ? { requestId } : {}),
        })
      : null

  const withLedger = (
    response: DashboardManualAssetResponse,
    sync: DashboardManualAssetLedgerSync | null
  ): DashboardManualAssetResponse => (sync ? { ...response, ledger: sync } : response)

  return {
    getManualAssets: async (): Promise<DashboardManualAssetsResponse> => {
      const rows = await repository.listManualAssets()
      return {
        items: rows.map(toManualAssetResponse),
      }
    },

    createManualAsset: async (
      input: DashboardManualAssetWriteInput & { requestId?: string }
    ): Promise<DashboardManualAssetResponse> => {
      const created = await repository.createManualAsset(toPersistenceInput(input))
      const sync = await mirror(created.assetId, created, input.requestId)
      return withLedger(toManualAssetResponse(created), sync)
    },

    updateManualAsset: async (
      assetId: number,
      input: DashboardManualAssetWriteInput & { requestId?: string }
    ): Promise<DashboardManualAssetResponse | null> => {
      const updated = await repository.updateManualAsset(assetId, toPersistenceInput(input))
      if (!updated) return null
      const sync = await mirror(assetId, updated, input.requestId)
      return withLedger(toManualAssetResponse(updated), sync)
    },

    deleteManualAsset: async (assetId: number, input: { requestId?: string } = {}) => {
      const deleted = await repository.deleteManualAsset(assetId)
      const sync = deleted ? await mirror(assetId, null, input.requestId) : null
      return {
        ok: deleted,
        assetId,
        ...(sync ? { ledger: sync } : {}),
      }
    },
  }
}
