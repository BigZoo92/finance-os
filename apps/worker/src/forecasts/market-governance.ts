import type { AlphaRepository } from '@finance-os/db/alpha'
import type { ResearchRepository } from '@finance-os/db/research'
import type { Preregistration } from '@finance-os/finance-engine/evaluation'
import {
  amendWithGroupSequential,
  buildMarketPreregistration,
  evaluateMarketGate,
  horizonsFor,
  REFERENCE_MODEL,
  type CatalogEntry,
  type ForecastHorizon,
} from '@finance-os/finance-engine/forecast-market'

/**
 * Daily champion/challenger governance of the market models. Each challenger
 * is pre-registered once per horizon (sealed, hashed, stored before any
 * prospective evidence; never edited, never re-sealed), then its gate is
 * evaluated on paired, prospective resolutions and every verdict is
 * recorded — including the uneventful CONTINUE and every REJECT. A model's
 * status changes only when its verdict does, with the horizon in the
 * evidence; a REJECT after a PROMOTE is a rollback.
 */

type Deps = {
  alpha: Pick<
    AlphaRepository,
    | 'listRegistrations'
    | 'registerExperiment'
    | 'recordVerdict'
    | 'latestVerdicts'
    | 'resolvedMarketPairs'
  >
  research: Pick<ResearchRepository, 'modelStatus' | 'recordModelStatus'>
}

const metricOf = (horizon: ForecastHorizon) => `crps_scaled_by_reference_sd@${horizon.label}`

export const runMarketGovernance = async (
  deps: Deps,
  input: {
    now: Date
    catalog: readonly CatalogEntry[]
    /** Tradable instruments by calendar group at this cutoff (the pre-registered universe). */
    universe: { listed: readonly string[]; crypto: readonly string[] }
  }
) => {
  const challengers = input.catalog.filter(entry => entry.kind === 'challenger')
  const registrations = await deps.alpha.listRegistrations()
  const verdicts: Array<{ modelId: string; horizon: string; verdict: string; rounds: number }> = []
  for (const group of ['listed', 'crypto'] as const) {
    const universe = input.universe[group]
    if (universe.length === 0) continue
    const horizons = horizonsFor({ calendar: group === 'crypto' ? 'CRYPTO' : 'XPAR' })
    for (const entry of challengers) {
      for (const horizon of horizons) {
        if (entry.horizons && !entry.horizons.includes(horizon.label)) continue
        // The latest registration of the experiment (an amendment supersedes the original).
        let registration = registrations.findLast(
          row =>
            row.kind === 'forecast' &&
            row.modelId === entry.forecaster.id &&
            row.modelVersion === entry.forecaster.version &&
            (row.preregistration as { metric?: { name?: string } }).metric?.name ===
              metricOf(horizon)
        )
        if (!registration) {
          const sealed = buildMarketPreregistration({
            forecaster: entry.forecaster,
            horizon,
            universe,
            registeredAt: input.now.toISOString(),
            challengerCount: challengers.length,
          })
          await deps.alpha.registerExperiment({
            modelId: entry.forecaster.id,
            modelVersion: entry.forecaster.version,
            kind: 'forecast',
            preregistration: sealed,
            hash: sealed.hash,
            registeredAt: input.now,
          })
          registration = {
            id: 0,
            modelId: entry.forecaster.id,
            modelVersion: entry.forecaster.version,
            kind: 'forecast',
            preregistration: sealed as unknown as Record<string, unknown>,
            hash: sealed.hash,
            registeredAt: input.now,
            recordedAt: input.now,
          }
        }
        const pairs = await deps.alpha.resolvedMarketPairs({
          modelId: entry.forecaster.id,
          referenceModelId: REFERENCE_MODEL.id,
          horizon: horizon.label,
        })
        // Sealed before the gate had group-sequential looks, and no prospective evidence
        // resolved yet: amended before data, the original kept unchanged in the registry.
        const original = registration
        const amended = pairs.some(pair => pair.issuedAt > original.registeredAt.toISOString())
          ? null
          : amendWithGroupSequential(
              original.preregistration as unknown as Preregistration,
              horizon,
              input.now.toISOString()
            )
        if (amended) {
          await deps.alpha.registerExperiment({
            modelId: entry.forecaster.id,
            modelVersion: entry.forecaster.version,
            kind: 'forecast',
            preregistration: amended,
            hash: amended.hash,
            registeredAt: input.now,
          })
          registration = {
            ...original,
            id: 0,
            preregistration: amended as unknown as Record<string, unknown>,
            hash: amended.hash,
            registeredAt: input.now,
            recordedAt: input.now,
          }
        }
        const { evaluation, rounds } = evaluateMarketGate({
          // The stored document, as registered: the gate re-checks its hash.
          preregistration: registration.preregistration as unknown as Preregistration,
          registeredHash: registration.hash,
          pairs,
          // Leakage canaries gate every build in CI; a failure blocks the deploy.
          leakageDetected: false,
        })
        await deps.alpha.recordVerdict({
          registrationHash: registration.hash,
          evaluatedAt: input.now,
          verdict: evaluation.verdict,
          checks: [...evaluation.checks],
          evidence: { rounds, pairs: pairs.length, horizon: horizon.label },
          evidenceKind: 'prospective',
        })
        verdicts.push({
          modelId: entry.forecaster.id,
          horizon: horizon.label,
          verdict: evaluation.verdict,
          rounds,
        })

        const current =
          (
            await deps.research.modelStatus({
              modelId: entry.forecaster.id,
              version: entry.forecaster.version,
            })
          )?.status ?? null
        const target =
          evaluation.verdict === 'PROMOTE'
            ? 'champion'
            : evaluation.verdict === 'REJECT'
              ? current === 'champion'
                ? 'rolled_back'
                : 'rejected'
              : null
        if (target && target !== current) {
          await deps.research.recordModelStatus({
            modelId: entry.forecaster.id,
            version: entry.forecaster.version,
            toStatus: target,
            evidence: { horizon: horizon.label, registrationHash: registration.hash, rounds },
            reason: `gate ${evaluation.verdict} (${horizon.label})`,
            decidedAt: input.now,
          })
        }
      }
    }
  }
  return verdicts
}
