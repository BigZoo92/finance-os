import { resolvePowensAssetType } from '@finance-os/finance-engine/accounts'
import type { PowensAccount } from '@finance-os/powens'

/**
 * Persisted `asset.asset_type` of a Powens account, with the ledger wrapper
 * knowledge (life insurance, capitalisation, PER, PEA, CTO and crypto are
 * investments; current, savings, deposit and term accounts are cash). A
 * structured Powens type is investment when its id or its label says so.
 * Name refinements only split cash or investment wrappers, so names are not
 * needed here.
 */
export const resolveAssetTypeFromPowensAccountType = (
  value: PowensAccount['type']
): 'cash' | 'investment' => {
  const typeHints =
    typeof value === 'string'
      ? [value]
      : value && typeof value === 'object'
        ? [value.id, value.name].filter(
            (hint): hint is string => typeof hint === 'string' && hint.length > 0
          )
        : []

  return typeHints.some(type => resolvePowensAssetType({ type, name: '' }) === 'investment')
    ? 'investment'
    : 'cash'
}
