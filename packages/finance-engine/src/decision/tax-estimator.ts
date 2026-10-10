import {
  estimateSaleTax,
  TaxInputError,
  type CryptoTaxEvent,
  type CtoLossCarryForward,
  type CtoTrade,
  type SaleTaxResult,
} from '../tax'
import { createDefaultSaleTaxEstimate } from './engine'
import type { SaleTaxEstimate, SaleTaxEstimator } from './types'

/**
 * Sale-tax estimates for the decision engine from the French tax module
 * (PMP across CTO accounts, crypto global-portfolio formula, untaxed
 * arbitrage inside PEA / assurance-vie / PER). Missing inputs are never
 * guessed: the estimate is `insufficient_data` and the engine turns the sale
 * into a review. The only approximation is explicit and labelled: a CTO line
 * not covered by the trade history uses the broker's cost basis at the flat tax.
 */

export type SaleTaxContext = {
  /** Every CTO trade of the household up to the decision date, in EUR; null when not reconstructed. */
  ctoTrades: CtoTrade[] | null
  ctoLossCarryForwards: CtoLossCarryForward[]
  /** Every digital-asset acquisition, exchange and disposal of the household; null when incomplete. */
  cryptoEvents: CryptoTaxEvent[] | null
  /** Total acquisition price carried from before `cryptoEvents` starts (last form 2086). */
  cryptoOpeningAcquisitionPriceEur: number | null
  /** Value of every digital asset of the household at the decision date. */
  cryptoPortfolioValueEur: number | null
  /** Flat tax rate used only by the labelled cost-basis approximation. */
  pfuRate: number | null
}

const APPROXIMATION_LINE =
  'Approximation : coût moyen du relevé du courtier, l’historique des achats ne couvre pas cette ligne.'

const fromTaxModule = (result: SaleTaxResult): SaleTaxEstimate => {
  switch (result.status) {
    case 'estimated':
      return { status: 'ok', taxEur: result.totalTaxEur, lines: [...result.reasoning] }
    case 'insufficient_data':
      return {
        status: 'insufficient_data',
        reason: result.reasoning.join(' ') || `données manquantes : ${result.missing.join(', ')}`,
      }
    case 'unsupported':
      return {
        status: 'insufficient_data',
        reason: result.reasoning.join(' ') || 'cas fiscal non modélisé',
      }
  }
}

export const createSaleTaxEstimator = (context: SaleTaxContext): SaleTaxEstimator => {
  const approximate =
    context.pfuRate === null ? null : createDefaultSaleTaxEstimate(context.pfuRate)
  return ({ account, holding, saleValueEur, date }) => {
    if (!(saleValueEur > 0)) return { status: 'ok', taxEur: 0, lines: [] }
    try {
      switch (account.wrapper) {
        case 'PEA':
        case 'PEA_PME':
          return fromTaxModule(
            estimateSaleTax({
              wrapper: 'PEA',
              saleDate: date,
              saleProceedsEur: saleValueEur,
              withdrawProceeds: false,
            })
          )
        case 'ASSURANCE_VIE':
        case 'PER':
          return fromTaxModule(
            estimateSaleTax({
              wrapper: account.wrapper,
              saleDate: date,
              saleProceedsEur: saleValueEur,
              withdrawProceeds: false,
            })
          )
        case 'CTO': {
          const unitPrice = holding.unitPriceEur
          if (context.ctoTrades !== null && unitPrice !== null && unitPrice > 0) {
            const result = estimateSaleTax({
              wrapper: 'CTO',
              saleDate: date,
              saleProceedsEur: saleValueEur,
              instrumentId: holding.instrumentId,
              accountId: account.id,
              quantity: saleValueEur / unitPrice,
              feesEur: 0,
              history: context.ctoTrades,
              openingLossCarryForwards: context.ctoLossCarryForwards,
            })
            if (result.status === 'estimated') return fromTaxModule(result)
          }
          if (!approximate) {
            return {
              status: 'insufficient_data',
              reason: 'historique des achats incomplet et taux du prélèvement forfaitaire inconnu',
            }
          }
          const fallback = approximate({ account, holding, saleValueEur, date })
          return fallback.status === 'ok'
            ? { ...fallback, lines: [...fallback.lines, APPROXIMATION_LINE] }
            : fallback
        }
        case 'CRYPTO': {
          if (context.cryptoEvents === null) {
            return {
              status: 'insufficient_data',
              reason:
                'historique crypto complet indisponible : le prix total d’acquisition du portefeuille est inconnu',
            }
          }
          return fromTaxModule(
            estimateSaleTax({
              wrapper: 'CRYPTO',
              consideration: 'FIAT',
              saleDate: date,
              saleProceedsEur: saleValueEur,
              feesEur: 0,
              history: context.cryptoEvents,
              ...(context.cryptoPortfolioValueEur === null
                ? {}
                : { portfolioValueEur: context.cryptoPortfolioValueEur }),
              ...(context.cryptoOpeningAcquisitionPriceEur === null
                ? {}
                : { openingTotalAcquisitionPriceEur: context.cryptoOpeningAcquisitionPriceEur }),
            })
          )
        }
        default:
          return {
            status: 'insufficient_data',
            reason: 'fiscalité de cette enveloppe non modélisée',
          }
      }
    } catch (error) {
      if (error instanceof TaxInputError) {
        return { status: 'insufficient_data', reason: `données fiscales invalides (${error.code})` }
      }
      throw error
    }
  }
}
