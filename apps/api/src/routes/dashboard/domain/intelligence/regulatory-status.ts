import type { DecisionRepository } from '@finance-os/db/decision'
import type { LedgerRepository } from '@finance-os/db/ledger'
import type { TokenStatus, VenueStatus } from '@finance-os/finance-engine/decision'
import {
  evaluateRegulatoryStatus,
  type RegisterContent,
  type RegisterName,
} from '@finance-os/finance-engine/regulatory'

/**
 * Regulatory status of the venues and stablecoins a decision depends on, from
 * the register snapshots recorded by the worker, as known at `knownAt`.
 *
 * - A register never retrieved, or last checked more than 7 days before
 *   `knownAt`, yields `unknown`, never `authorized`.
 * - Only instruments recorded as stablecoins get an EMT status: a crypto-asset
 *   that is not an e-money token is not reported "not authorised".
 * - Venues absent from the venue table are left out (the caller reports them
 *   as unknown).
 */
export type RegulatoryStatusEvaluator = (input: {
  knownAt: Date
  venueIds: string[]
  symbols: string[]
}) => Promise<{ venues: VenueStatus[]; tokens: TokenStatus[] }>

type VenueRow = Awaited<ReturnType<DecisionRepository['listVenues']>>[number]

export const createRegulatoryStatusEvaluator =
  (deps: {
    decision: Pick<DecisionRepository, 'registerAsOf'> & {
      // The repository returns a thenable query builder; only the rows are needed.
      listVenues: () => PromiseLike<VenueRow[]>
    }
    ledger: Pick<LedgerRepository, 'getInstruments'>
  }): RegulatoryStatusEvaluator =>
  async ({ knownAt, venueIds, symbols }) => {
    const requested = new Set(venueIds)
    const [venueRows, instruments] = await Promise.all([
      requested.size > 0 ? deps.decision.listVenues() : Promise.resolve([]),
      deps.ledger.getInstruments(symbols.map(symbol => `crypto:${symbol.trim().toUpperCase()}`)),
    ])
    const venues = venueRows.filter(venue => requested.has(venue.id))
    const stablecoins = instruments
      .filter(instrument => instrument.kind === 'stablecoin')
      .map(instrument => instrument.id.slice('crypto:'.length))
    if (venues.length === 0 && stablecoins.length === 0) return { venues: [], tokens: [] }

    // Only the registers these venues and stablecoins depend on.
    const registers = new Set<RegisterName>(
      venues.flatMap(venue => venue.registerMatchers.map(matcher => matcher.register))
    )
    if (stablecoins.length > 0) registers.add('esma_emt')
    const contents = await Promise.all(
      [...registers].map(async (register): Promise<RegisterContent[]> => {
        const content = await deps.decision.registerAsOf({ register, knownAt })
        return content ? [{ register, ...content }] : []
      })
    )
    return evaluateRegulatoryStatus({
      now: knownAt,
      venues,
      registers: contents.flat(),
      stablecoins,
    })
  }
