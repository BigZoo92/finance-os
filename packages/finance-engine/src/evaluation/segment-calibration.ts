/**
 * Hierarchical calibration with an explicit fallback (study 06 §7, ledger
 * FC-16 and EV-13).
 *
 * "When Finance-OS says 70 %, how often does it happen?" must have an
 * empirical answer, measured on enough independent resolutions. A single
 * instrument rarely has them, so calibration is read on the most specific
 * segment that does (for example instrument → asset class → horizon →
 * global), and the report says which segment answered and why the more
 * specific ones were refused. Every count here is an effective count: the
 * number of non-overlapping resolution windows (`nonOverlappingSubset`), so
 * 21-day forecasts issued daily, or ten ETFs resolving on the same date, are
 * not counted as independent evidence.
 */
import {
  corpReliabilityDiagram,
  effectiveWilsonInterval,
  pitHistogram,
  type BrierDecomposition,
  type ProportionInterval,
} from './calibration'
import { nonOverlappingSubset } from './effective-sample'
import {
  assertBinaryOutcome,
  assertNonEmpty,
  assertOpenUnitInterval,
  assertPositive,
  assertPositiveInteger,
  assertProbability,
  valueAt,
} from './internal'
import type { BinaryOutcome } from './scoring'

/**
 * Buckets of P(r > 0) centred on the round probabilities a page states:
 * [0, 0.05), [0.05, 0.15), …, [0.65, 0.75), …, [0.95, 1], so "70 %" is read
 * on the 65–75 % bucket (study 06 §7).
 */
export const DEFAULT_BUCKET_EDGES: readonly number[] = [
  0, 0.05, 0.15, 0.25, 0.35, 0.45, 0.55, 0.65, 0.75, 0.85, 0.95, 1,
]

export type SegmentedResolution = {
  /** The forecast's P(r > 0), or any binary-event probability. */
  readonly probability: number
  /** 1 when the event occurred (r > 0). */
  readonly outcome: BinaryOutcome
  /** PIT of the realised value under the forecast distribution, in [0, 1]. */
  readonly pit: number
  /** The outcome window (issuedAt, resolvedAt], in a common time unit. */
  readonly issuedAt: number
  readonly resolvedAt: number
  /** Every segment the forecast belongs to, e.g. ['instrument:IWDA|63s', 'asset_class:equity|63s', 'horizon:63s', 'global']. */
  readonly segments: readonly string[]
}

export type CalibrationBucket = {
  readonly lower: number
  readonly upper: number
  readonly count: number
  /** Non-overlapping resolution windows among the bucket's forecasts. */
  readonly effectiveCount: number
  readonly events: number
  readonly meanForecast: number | null
  readonly realizedFrequency: number | null
  /** Wilson interval of the realised frequency at the effective count. */
  readonly interval: ProportionInterval | null
  /** effectiveCount ≥ minEffectiveResolutions. */
  readonly measurable: boolean
}

export type SegmentCalibrationReport = {
  readonly segment: string
  readonly resolutions: number
  readonly effectiveResolutions: number
  /** Reliability of the probability forecasts by bucket. */
  readonly buckets: readonly CalibrationBucket[]
  readonly pitHistogram: readonly number[]
  /** CORP decomposition of the Brier score: miscalibration (MCB), discrimination, uncertainty. */
  readonly decomposition: BrierDecomposition
}

export type SegmentRejection = {
  readonly segment: string
  readonly resolutions: number
  readonly effectiveResolutions: number
  readonly reason: 'NO_RESOLUTIONS' | 'INSUFFICIENT_EFFECTIVE_RESOLUTIONS'
  readonly detail: string
}

export type EmpiricalFrequency = {
  /** The probability that was asked about. */
  readonly probability: number
  /** The segment whose bucket answered. */
  readonly segment: string
  readonly bucket: { readonly lower: number; readonly upper: number }
  readonly realizedFrequency: number
  readonly interval: ProportionInterval
  readonly resolutions: number
  readonly effectiveResolutions: number
  /** More specific segments whose bucket was too thin, most specific first. */
  readonly rejected: readonly SegmentRejection[]
}

export type HierarchicalCalibration = {
  /** Calibration of the most specific segment with enough effective resolutions, or null. */
  readonly chosen: SegmentCalibrationReport | null
  /** Segments refused before the chosen one (all of them when none qualifies). */
  readonly rejected: readonly SegmentRejection[]
  /**
   * Empirical definition of a stated probability p: the realised frequency in
   * the bucket containing p, on the most specific segment where THAT bucket
   * has at least `minEffectiveResolutions` effective resolutions; null when
   * no segment has. Null means "not yet measurable", never "calibrated".
   */
  readonly empiricalFrequencyFor: (probability: number) => EmpiricalFrequency | null
}

const assertBucketEdges = (edges: readonly number[]) => {
  if (edges.length < 2 || edges[0] !== 0 || edges.at(-1) !== 1) {
    throw new RangeError('bucketEdges must start at 0, end at 1 and hold at least two edges.')
  }
  for (const [index, edge] of edges.entries()) {
    if (index > 0 && !(edge > valueAt(edges, index - 1))) {
      throw new RangeError('bucketEdges must be strictly increasing.')
    }
  }
}

/** Bucket [e_k, e_{k+1}) containing p; the last bucket is closed at 1. */
const bucketIndex = (edges: readonly number[], probability: number): number => {
  for (let index = 0; index < edges.length - 2; index += 1) {
    if (probability < valueAt(edges, index + 1)) {
      return index
    }
  }
  return edges.length - 2
}

const effectiveCount = (resolutions: readonly SegmentedResolution[]) =>
  nonOverlappingSubset(resolutions).length

const rejection = (
  segment: string,
  resolutions: readonly SegmentedResolution[],
  effective: number,
  minimum: number,
  scope: string
): SegmentRejection =>
  resolutions.length === 0
    ? {
        segment,
        resolutions: 0,
        effectiveResolutions: 0,
        reason: 'NO_RESOLUTIONS',
        detail: `No resolved forecast in ${scope}.`,
      }
    : {
        segment,
        resolutions: resolutions.length,
        effectiveResolutions: effective,
        reason: 'INSUFFICIENT_EFFECTIVE_RESOLUTIONS',
        detail: `${effective} effective resolutions in ${scope} (${resolutions.length} rows), ${minimum} required.`,
      }

/**
 * Hierarchical calibration fallback: walks `hierarchy` from the most specific
 * segment to the least specific one and reports the first whose resolutions
 * span at least `minEffectiveResolutions` non-overlapping windows.
 *
 * The report holds the reliability of P(r > 0) per bucket (realised frequency
 * with a Wilson interval at the bucket's effective count, `measurable` when
 * that count reaches the minimum), the PIT histogram, and the CORP
 * decomposition of the Brier score (Dimitriadis, Gneiting & Jordan, PNAS
 * 118(8), 2021), whose MCB is the miscalibration to monitor.
 *
 * The effective count treats forecasts sharing a window as one, whatever
 * their instrument: conservative for cross-sectionally correlated outcomes,
 * pessimistic for independent ones. `hierarchy` lists distinct segment keys;
 * a resolution belongs to every segment named in its `segments`.
 */
export const hierarchicalCalibration = ({
  resolutions,
  hierarchy,
  minEffectiveResolutions,
  bucketEdges = DEFAULT_BUCKET_EDGES,
  pitBins = 10,
  confidence = 0.95,
}: {
  readonly resolutions: readonly SegmentedResolution[]
  readonly hierarchy: readonly string[]
  readonly minEffectiveResolutions: number
  readonly bucketEdges?: readonly number[]
  readonly pitBins?: number
  readonly confidence?: number
}): HierarchicalCalibration => {
  assertNonEmpty(hierarchy, 'hierarchy')
  if (new Set(hierarchy).size !== hierarchy.length) {
    throw new RangeError('hierarchy must not repeat a segment.')
  }
  assertPositive(minEffectiveResolutions, 'minEffectiveResolutions')
  assertBucketEdges(bucketEdges)
  assertPositiveInteger(pitBins, 'pitBins')
  assertOpenUnitInterval(confidence, 'confidence')
  for (const resolution of resolutions) {
    assertProbability(resolution.probability, 'probability')
    assertBinaryOutcome(resolution.outcome, 'outcome')
    assertProbability(resolution.pit, 'pit')
  }
  // Validates every window once, before any segment is read.
  nonOverlappingSubset(resolutions)

  const members = hierarchy.map(segment => ({
    segment,
    resolutions: resolutions.filter(resolution => resolution.segments.includes(segment)),
  }))
  const bucketCount = bucketEdges.length - 1

  const bucketsOf = (segmentResolutions: readonly SegmentedResolution[]) =>
    Array.from({ length: bucketCount }, (_, bucket) =>
      segmentResolutions.filter(
        resolution => bucketIndex(bucketEdges, resolution.probability) === bucket
      )
    )

  const summarizeBucket = (
    bucket: number,
    inBucket: readonly SegmentedResolution[]
  ): CalibrationBucket => {
    const count = inBucket.length
    const effective = effectiveCount(inBucket)
    const events = inBucket.reduce((total, resolution) => total + resolution.outcome, 0)
    const forecastTotal = inBucket.reduce((total, resolution) => total + resolution.probability, 0)
    const empty = count === 0
    return {
      lower: valueAt(bucketEdges, bucket),
      upper: valueAt(bucketEdges, bucket + 1),
      count,
      effectiveCount: effective,
      events,
      meanForecast: empty ? null : forecastTotal / count,
      realizedFrequency: empty ? null : events / count,
      interval: empty
        ? null
        : effectiveWilsonInterval({
            proportion: events / count,
            effectiveTrials: effective,
            confidence,
          }),
      measurable: effective >= minEffectiveResolutions,
    }
  }

  const rejected: SegmentRejection[] = []
  let chosen: SegmentCalibrationReport | null = null
  for (const { segment, resolutions: segmentResolutions } of members) {
    const effective = effectiveCount(segmentResolutions)
    if (segmentResolutions.length === 0 || effective < minEffectiveResolutions) {
      rejected.push(
        rejection(segment, segmentResolutions, effective, minEffectiveResolutions, segment)
      )
      continue
    }
    chosen = {
      segment,
      resolutions: segmentResolutions.length,
      effectiveResolutions: effective,
      buckets: bucketsOf(segmentResolutions).map((inBucket, bucket) =>
        summarizeBucket(bucket, inBucket)
      ),
      pitHistogram: pitHistogram(
        segmentResolutions.map(resolution => resolution.pit),
        pitBins
      ),
      decomposition: corpReliabilityDiagram({
        forecasts: segmentResolutions.map(resolution => resolution.probability),
        outcomes: segmentResolutions.map(resolution => resolution.outcome),
      }).decomposition,
    }
    break
  }

  const empiricalFrequencyFor = (probability: number): EmpiricalFrequency | null => {
    assertProbability(probability, 'probability')
    const bucket = bucketIndex(bucketEdges, probability)
    const lower = valueAt(bucketEdges, bucket)
    const upper = valueAt(bucketEdges, bucket + 1)
    const thin: SegmentRejection[] = []
    for (const { segment, resolutions: segmentResolutions } of members) {
      const inBucket = segmentResolutions.filter(
        resolution => bucketIndex(bucketEdges, resolution.probability) === bucket
      )
      const summary = summarizeBucket(bucket, inBucket)
      if (summary.measurable && summary.realizedFrequency !== null && summary.interval !== null) {
        return {
          probability,
          segment,
          bucket: { lower, upper },
          realizedFrequency: summary.realizedFrequency,
          interval: summary.interval,
          resolutions: summary.count,
          effectiveResolutions: summary.effectiveCount,
          rejected: thin,
        }
      }
      thin.push(
        rejection(
          segment,
          inBucket,
          summary.effectiveCount,
          minEffectiveResolutions,
          `${segment} for P in [${lower}, ${upper}${upper === 1 ? ']' : ')'}`
        )
      )
    }
    return null
  }

  return { chosen, rejected, empiricalFrequencyFor }
}
