import type { AlphaRepository } from '@finance-os/db/alpha'
import type { ResearchRepository } from '@finance-os/db/research'
import type { Preregistration } from '@finance-os/finance-engine/evaluation'
import {
  amendToCurrentRule,
  buildMarketPreregistration,
  CRYPTO_HORIZONS,
  EQUITY_HORIZONS,
  evaluateMarketGate,
  horizonsFor,
  marketLedger,
  marketLedgerSlotOf,
  marketPlannedRounds,
  MARKET_REFERENCES,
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
 * evidence; a REJECT after a PROMOTE is a rollback. A PROMOTE here means
 * better forecasts than the reference, never net alpha.
 *
 * Every registration holds one slot of the market alpha-spending ledger;
 * new slots go first to the horizons with the most non-overlapping
 * resolutions (the ones that can gather evidence), then in catalog order.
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

type Registration = Awaited<ReturnType<AlphaRepository['listRegistrations']>>[number]

const metricOf = (horizon: ForecastHorizon) => `crps_scaled_by_reference_sd@${horizon.label}`
const HORIZONS = [...EQUITY_HORIZONS, ...CRYPTO_HORIZONS]

/** Key of a model in the leakage probe's output. */
export const leakageKey = (modelId: string, version: string) => `${modelId}@${version}`

/** Earliest registration instant of an amendment chain (the evidence window it opened). */
const chainStart = (registration: Registration, byHash: ReadonlyMap<string, Registration>) => {
  let start = registration.registeredAt
  let current: Registration | undefined = registration
  const seen = new Set<string>()
  while (current && !seen.has(current.hash)) {
    seen.add(current.hash)
    if (current.registeredAt < start) start = current.registeredAt
    const amends: string | undefined = (current.preregistration as { amends?: string }).amends
    current = amends ? byHash.get(amends) : undefined
  }
  return start
}

export const runMarketGovernance = async (
  deps: Deps,
  input: {
    now: Date
    catalog: readonly CatalogEntry[]
    /** Tradable instruments by calendar group at this cutoff (the pre-registered universe). */
    universe: { listed: readonly string[]; crypto: readonly string[] }
    /**
     * Models whose forecasts changed when data after the cutoff was perturbed
     * (`leakageKey`), from this cycle's runtime probe. A leaking model, or a
     * leaking reference, fails its gates' `no_pit_leakage` check: REJECT.
     */
    leakingModels?: ReadonlySet<string>
  }
) => {
  const challengers = input.catalog.filter(entry => entry.kind === 'challenger')
  const registrations = await deps.alpha.listRegistrations()
  const byHash = new Map(registrations.map(row => [row.hash, row]))
  let nextSlot = marketLedger(registrations).nextSlot
  const takeSlot = () => {
    nextSlot += 1
    return nextSlot - 1
  }
  const leaking = input.leakingModels ?? new Set<string>()
  // M0 or the short-history reference M0s: a leaking reference taints every gate.
  const referenceLeaks = MARKET_REFERENCES.some(reference =>
    leaking.has(leakageKey(reference.id, reference.version))
  )

  const fromCatalog = (['listed', 'crypto'] as const)
    .filter(group => input.universe[group].length > 0)
    .flatMap(group =>
      challengers.flatMap(entry =>
        horizonsFor({ calendar: group === 'crypto' ? 'CRYPTO' : 'XPAR' })
          .filter(horizon => !entry.horizons || entry.horizons.includes(horizon.label))
          .map(horizon => ({
            modelId: entry.forecaster.id,
            version: entry.forecaster.version,
            horizon,
            universe: input.universe[group],
            entry: entry as CatalogEntry | null,
          }))
      )
    )
  // Registered experiments of a model absent from this cycle's catalog (an opt-in challenger
  // that did not run today) are not judged, but are still moved to the current rule before
  // any of their evidence resolves: no registration may stay outside the ledger.
  const covered = new Set(
    fromCatalog.map(item => `${item.modelId}@${item.version}@${metricOf(item.horizon)}`)
  )
  const superseded = new Set(
    registrations.flatMap(row => {
      const amends = (row.preregistration as { amends?: string }).amends
      return amends ? [amends] : []
    })
  )
  const orphans = registrations.flatMap(row => {
    const metric = (row.preregistration as { metric?: { name?: string } }).metric?.name ?? ''
    const horizon = HORIZONS.find(candidate => metricOf(candidate) === metric)
    if (row.kind !== 'forecast' || !horizon || superseded.has(row.hash)) return []
    const key = `${row.modelId}@${row.modelVersion}@${metric}`
    if (covered.has(key)) return []
    covered.add(key)
    return [{ modelId: row.modelId, version: row.modelVersion, horizon, universe: [], entry: null }]
  })
  const experiments = [...fromCatalog, ...orphans]
    // Stable: ledger slots go first to the horizons that can gather the most evidence.
    .toSorted(
      (left, right) => marketPlannedRounds(right.horizon) - marketPlannedRounds(left.horizon)
    )

  const verdicts: Array<{ modelId: string; horizon: string; verdict: string; rounds: number }> = []
  for (const { modelId, version, horizon, universe, entry } of experiments) {
    // The latest registration of the experiment (an amendment supersedes the original).
    let registration = registrations.findLast(
      row =>
        row.kind === 'forecast' &&
        row.modelId === modelId &&
        row.modelVersion === version &&
        (row.preregistration as { metric?: { name?: string } }).metric?.name === metricOf(horizon)
    )
    const record = async (sealed: Preregistration) => {
      await deps.alpha.registerExperiment({
        modelId,
        modelVersion: version,
        kind: 'forecast',
        preregistration: sealed,
        hash: sealed.hash,
        registeredAt: input.now,
      })
      const row: Registration = {
        id: 0,
        modelId,
        modelVersion: version,
        kind: 'forecast',
        preregistration: sealed,
        hash: sealed.hash,
        registeredAt: input.now,
        recordedAt: input.now,
      }
      byHash.set(row.hash, row)
      return row
    }
    if (!registration) {
      if (!entry) continue
      registration = await record(
        buildMarketPreregistration({
          forecaster: entry.forecaster,
          horizon,
          universe,
          registeredAt: input.now.toISOString(),
          ledgerSlot: takeSlot(),
        })
      )
    }
    const pairs = await deps.alpha.resolvedMarketPairs({
      modelId,
      referenceModelId: REFERENCE_MODEL.id,
      horizon: horizon.label,
    })
    // Amendment before data only: no prospective evidence of this registration, or of any
    // registration it amends, has resolved. The replaced documents stay in the registry.
    const opened = chainStart(registration, byHash).toISOString()
    if (!pairs.some(pair => pair.issuedAt > opened)) {
      const current = registration.preregistration as unknown as Preregistration
      const inherited = marketLedgerSlotOf(current) !== null
      const amended = amendToCurrentRule(current, horizon, input.now.toISOString(), nextSlot)
      if (amended) {
        if (!inherited) takeSlot()
        registration = await record(amended)
      }
    }
    if (!entry) continue
    const { evaluation, rounds } = evaluateMarketGate({
      // The stored document, as registered: the gate re-checks its hash.
      preregistration: registration.preregistration as unknown as Preregistration,
      registeredHash: registration.hash,
      pairs,
      leakageDetected:
        referenceLeaks || leaking.has(leakageKey(entry.forecaster.id, entry.forecaster.version)),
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
        reason:
          evaluation.verdict === 'PROMOTE'
            ? `forecast gate PROMOTE (${horizon.label}): better forecasts than the reference, not alpha`
            : `forecast gate ${evaluation.verdict} (${horizon.label})`,
        decidedAt: input.now,
      })
    }
  }
  return verdicts
}
