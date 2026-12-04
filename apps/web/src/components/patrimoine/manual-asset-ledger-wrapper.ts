import type {
  DashboardManualAssetLedgerSync,
  DashboardManualAssetLedgerWrapper,
} from '@/features/dashboard-types'

/** Select value for "not shared": Radix Select reserves the empty string. */
export const LEDGER_WRAPPER_NONE = 'none'

export const LEDGER_WRAPPER_OPTIONS: ReadonlyArray<{
  value: DashboardManualAssetLedgerWrapper
  label: string
}> = [
  { value: 'LIVRET_A', label: 'Livret A' },
  { value: 'LDDS', label: 'LDDS' },
  { value: 'LEP', label: 'LEP' },
  { value: 'CURRENT', label: 'Compte courant' },
  { value: 'SAVINGS_OTHER', label: 'Autre épargne' },
  { value: 'ASSURANCE_VIE', label: 'Assurance-vie' },
  { value: 'PER', label: 'PER' },
  { value: 'PEA', label: 'PEA' },
  { value: 'PEA_PME', label: 'PEA-PME' },
  { value: 'CTO', label: 'CTO' },
  { value: 'CRYPTO', label: 'Crypto' },
]

const REGULATED: ReadonlySet<DashboardManualAssetLedgerWrapper> = new Set([
  'LIVRET_A',
  'LDDS',
  'LEP',
])
const OTHER_CASH: ReadonlySet<DashboardManualAssetLedgerWrapper> = new Set([
  'CURRENT',
  'SAVINGS_OTHER',
])

export const toLedgerWrapper = (value: string): DashboardManualAssetLedgerWrapper | null =>
  LEDGER_WRAPPER_OPTIONS.find(option => option.value === value)?.value ?? null

export const ledgerWrapperLabel = (wrapper: DashboardManualAssetLedgerWrapper | null) =>
  LEDGER_WRAPPER_OPTIONS.find(option => option.value === wrapper)?.label ?? null

/** What the advisor will do with the asset under the chosen wrapper. */
export const ledgerWrapperHelp = (wrapper: DashboardManualAssetLedgerWrapper | null) => {
  if (wrapper === null) {
    return 'L’actif compte dans votre patrimoine, mais le conseiller ne le voit pas.'
  }
  if (REGULATED.has(wrapper)) {
    return 'Transmis comme un solde d’épargne réglementée : le conseiller tient compte du plafond et du taux de cette enveloppe.'
  }
  if (OTHER_CASH.has(wrapper)) {
    return 'Transmis comme un solde de liquidités, à la date de valorisation.'
  }
  return 'Transmis comme une ligne unique, sans détail des titres : le conseiller la compte dans votre patrimoine mais s’abstient sur sa répartition.'
}

/** Discreet outcome of the last save for the advisor; null when nothing to say. */
export const ledgerSyncStatus = (
  sync: DashboardManualAssetLedgerSync | undefined
): { tone: 'neutral' | 'attention'; label: string } | null => {
  if (sync === 'synced') return { tone: 'neutral', label: 'Conseiller mis à jour' }
  if (sync === 'failed')
    return { tone: 'attention', label: 'Conseiller non mis à jour, réenregistrez pour réessayer' }
  return null
}
