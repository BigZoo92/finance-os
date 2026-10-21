import type { MarketInstrument } from '../../market/types'
import type { RegimeConfigInput } from '../../regime/config'
import {
  createCrossSectionalMomentumForecaster,
  createGarchForecaster,
  createHarForecaster,
  createRegimeScaledForecaster,
  createTimeSeriesMomentumForecaster,
} from './models/challengers'
import {
  createReferenceForecaster,
  REFERENCE_MODEL_CONFIG,
  type ReferenceModelConfig,
} from './models/reference'
import {
  CRYPTO_HORIZONS,
  EQUITY_HORIZONS,
  type ForecastHorizon,
  type ForecastModelFamily,
  type MarketForecaster,
} from './types'

/**
 * The market model catalog: the reference (champion from day one, never
 * removed) and the challengers that run in shadow until their pre-registered
 * gate passes on prospective evidence. Families that cannot be tested
 * cleanly with the data Finance-OS may lawfully use are declared, with the
 * reason, instead of being faked.
 */

export type CatalogEntry = {
  readonly forecaster: MarketForecaster
  readonly kind: 'reference' | 'challenger'
  readonly initialStatus: 'champion' | 'shadow'
}

export const createMarketModelCatalog = (
  options: {
    readonly referenceConfig?: ReferenceModelConfig
    readonly regimeConfig?: RegimeConfigInput
  } = {}
): CatalogEntry[] => [
  {
    forecaster: createReferenceForecaster(options.referenceConfig ?? REFERENCE_MODEL_CONFIG),
    kind: 'reference',
    initialStatus: 'champion',
  },
  { forecaster: createTimeSeriesMomentumForecaster(), kind: 'challenger', initialStatus: 'shadow' },
  {
    forecaster: createCrossSectionalMomentumForecaster(),
    kind: 'challenger',
    initialStatus: 'shadow',
  },
  { forecaster: createGarchForecaster(), kind: 'challenger', initialStatus: 'shadow' },
  { forecaster: createHarForecaster(), kind: 'challenger', initialStatus: 'shadow' },
  {
    forecaster: createRegimeScaledForecaster(options.regimeConfig ?? {}),
    kind: 'challenger',
    initialStatus: 'shadow',
  },
]

/** Families not run, and why (re-examined when data or licences change). */
export const UNTESTED_FAMILIES: ReadonlyArray<{
  readonly family: ForecastModelFamily
  readonly reason: string
}> = [
  {
    family: 'value',
    reason:
      'aucun fondamental point-in-time sous licence : les ratios actuels réécrits rétroactivement créeraient une fuite',
  },
  { family: 'quality', reason: 'même limite que value : fondamentaux point-in-time indisponibles' },
  {
    family: 'fundamental_revision',
    reason: 'aucune source de révisions d’analystes datées accessible',
  },
  {
    family: 'liquidity',
    reason:
      'pas de fourchettes achat-vente historiques ; volumes seuls insuffisants pour des ETF UCITS multi-places',
  },
  {
    family: 'neural',
    reason:
      'quelques milliers d’observations indépendantes pour quelques dizaines de fonds : un réseau surapprendrait (Gu, Kelly & Xiu 2020 portent sur des milliers d’actions)',
  },
  {
    family: 'tree',
    reason:
      'reporté : à ouvrir comme challenger une fois des caractéristiques au-delà des prix disponibles ; sur prix seuls il double les familles momentum et volatilité',
  },
  { family: 'regularized_linear', reason: 'reporté pour la même raison que tree' },
  {
    family: 'event',
    reason:
      'extraction d’événements par LLM sans clé API dans cet environnement ; GDELT limité (429)',
  },
  {
    family: 'graph',
    reason: 'aucune caractéristique de graphe promue dans la partition world à ce jour',
  },
  {
    family: 'llm',
    reason: 'challenger LLM prêt à être scoré en shadow mais sans clé API configurée',
  },
  {
    family: 'macro_state',
    reason:
      'séries macro FRED interdites de stockage par leurs conditions ; vintages BCE à intégrer',
  },
]

export const horizonsFor = (
  instrument: Pick<MarketInstrument, 'calendar'>
): readonly ForecastHorizon[] =>
  instrument.calendar === 'CRYPTO' ? CRYPTO_HORIZONS : EQUITY_HORIZONS
