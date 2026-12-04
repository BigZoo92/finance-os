import type { MarketInstrument } from '../../market/types'
import type { RegimeConfigInput } from '../../regime/config'
import {
  createCrossSectionalMomentumForecaster,
  createGarchForecaster,
  createHarForecaster,
  createRegimeScaledForecaster,
  createTimeSeriesMomentumForecaster,
} from './models/challengers'
import { createEventConditionedForecaster, type EventExposure } from './models/event-conditioned'
import { createLearnedVolatilityForecaster, LEARNED_VOLATILITY_PREFIX } from './models/learned'
import { createLlmForecaster, type LlmQuantiles } from './models/llm'
import {
  createReferenceForecaster,
  REFERENCE_MODEL_CONFIG,
  type ReferenceModelConfig,
} from './models/reference'
import {
  createShortHistoryForecaster,
  SHORT_HISTORY_CONFIG,
  type ShortHistoryConfig,
} from './models/short-history'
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
  /** Horizons the model forecasts (all of the calendar's when absent). */
  readonly horizons?: readonly ForecastHorizon['label'][]
}

export const createMarketModelCatalog = (
  options: {
    readonly referenceConfig?: ReferenceModelConfig
    readonly shortHistoryConfig?: ShortHistoryConfig
    readonly regimeConfig?: RegimeConfigInput
    /** Graph-derived event exposures known now (null: no source, the event model abstains). */
    readonly eventExposures?: readonly EventExposure[] | null
    /** Answers of a configured language model; absent, the `llm` challenger is not in the catalog. */
    readonly llm?: { readonly modelId: string; readonly answers: ReadonlyMap<string, LlmQuantiles> }
  } = {}
): CatalogEntry[] => [
  {
    forecaster: createReferenceForecaster(options.referenceConfig ?? REFERENCE_MODEL_CONFIG),
    kind: 'reference',
    initialStatus: 'champion',
  },
  // The reference of instruments with one year of history (120–503 returns), where M0
  // abstains; it abstains wherever M0 applies. A reference: never registered, never promoted.
  {
    forecaster: createShortHistoryForecaster(options.shortHistoryConfig ?? SHORT_HISTORY_CONFIG),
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
  {
    forecaster: createEventConditionedForecaster(options.eventExposures ?? null),
    kind: 'challenger',
    initialStatus: 'shadow',
  },
  ...(options.llm
    ? [
        {
          forecaster: createLlmForecaster(options.llm),
          kind: 'challenger' as const,
          initialStatus: 'shadow' as const,
        },
      ]
    : []),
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
    family: 'llm',
    reason:
      'implémenté (`market.llm.quantiles`) mais ne tourne qu’avec une clé de modèle et MARKET_LLM_CHALLENGER_ENABLED ; preuve prospective seulement (les données d’entraînement d’un modèle contaminent tout backtest)',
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

/**
 * Challengers born from postmortems, rebuilt from their registered model id
 * and version (`market.learned.vol_scale.<assetClass>.<horizon>`,
 * `scale=1.40`): the parameters are part of the sealed pre-registration.
 */
export const learnedCatalogEntries = (
  models: ReadonlyArray<{ readonly modelId: string; readonly modelVersion: string }>
): CatalogEntry[] => {
  const entries = new Map<string, CatalogEntry>()
  for (const model of models) {
    if (!model.modelId.startsWith(`${LEARNED_VOLATILITY_PREFIX}.`)) continue
    const [assetClass, horizon] = model.modelId
      .slice(LEARNED_VOLATILITY_PREFIX.length + 1)
      .split('.')
    const scale = Number(model.modelVersion.replace('scale=', ''))
    if (!assetClass || !horizon || !(scale > 0)) continue
    const forecaster = createLearnedVolatilityForecaster({
      assetClass: assetClass as Parameters<
        typeof createLearnedVolatilityForecaster
      >[0]['assetClass'],
      horizon: horizon as ForecastHorizon['label'],
      scale,
    })
    entries.set(`${forecaster.id}@${forecaster.version}`, {
      forecaster,
      kind: 'challenger',
      initialStatus: 'shadow',
      horizons: [horizon as ForecastHorizon['label']],
    })
  }
  return [...entries.values()]
}
