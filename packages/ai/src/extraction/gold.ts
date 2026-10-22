/**
 * Gold-set scoring for extraction tiers. A tier is a predictor from an
 * example to a set of labels, or `null` when it abstains (model not
 * configured, call failed): abstentions are counted apart and never scored as
 * empty answers. Micro precision and recall over labels; the measured
 * precision on a predicate is what promotion requires before an extractor's
 * claims can ever leave quarantine.
 */

export type GoldExample<TLabel extends string> = {
  readonly id: string
  readonly labels: readonly TLabel[]
}

export type LabelScore = {
  readonly label: string
  readonly truePositives: number
  readonly falsePositives: number
  readonly falseNegatives: number
  readonly precision: number | null
  readonly recall: number | null
}

export type GoldScore = {
  readonly examples: number
  readonly scored: number
  readonly abstained: number
  readonly exactMatches: number
  readonly truePositives: number
  readonly falsePositives: number
  readonly falseNegatives: number
  /** Null when the tier predicted nothing (no denominator). */
  readonly precision: number | null
  readonly recall: number | null
  readonly f1: number | null
  readonly perLabel: readonly LabelScore[]
  readonly errors: ReadonlyArray<{ id: string; missing: string[]; extra: string[] }>
}

const ratio = (numerator: number, denominator: number) =>
  denominator === 0 ? null : numerator / denominator

export const scoreMultiLabel = <TLabel extends string>(
  examples: readonly GoldExample<TLabel>[],
  predictions: ReadonlyMap<string, readonly string[] | null>
): GoldScore => {
  const perLabel = new Map<string, { tp: number; fp: number; fn: number }>()
  const bump = (label: string, field: 'tp' | 'fp' | 'fn') => {
    const entry = perLabel.get(label) ?? { tp: 0, fp: 0, fn: 0 }
    entry[field] += 1
    perLabel.set(label, entry)
  }
  let abstained = 0
  let exactMatches = 0
  const errors: Array<{ id: string; missing: string[]; extra: string[] }> = []
  for (const example of examples) {
    const predicted = predictions.get(example.id)
    if (predicted === null || predicted === undefined) {
      abstained += 1
      continue
    }
    const expected = new Set<string>(example.labels)
    const actual = new Set(predicted)
    const missing = [...expected].filter(label => !actual.has(label)).sort()
    const extra = [...actual].filter(label => !expected.has(label)).sort()
    for (const label of actual) bump(label, expected.has(label) ? 'tp' : 'fp')
    for (const label of missing) bump(label, 'fn')
    if (missing.length === 0 && extra.length === 0) exactMatches += 1
    else errors.push({ id: example.id, missing, extra })
  }
  const totals = [...perLabel.values()].reduce(
    (sum, entry) => ({ tp: sum.tp + entry.tp, fp: sum.fp + entry.fp, fn: sum.fn + entry.fn }),
    { tp: 0, fp: 0, fn: 0 }
  )
  const precision = ratio(totals.tp, totals.tp + totals.fp)
  const recall = ratio(totals.tp, totals.tp + totals.fn)
  return {
    examples: examples.length,
    scored: examples.length - abstained,
    abstained,
    exactMatches,
    truePositives: totals.tp,
    falsePositives: totals.fp,
    falseNegatives: totals.fn,
    precision,
    recall,
    f1:
      precision === null || recall === null || precision + recall === 0
        ? null
        : (2 * precision * recall) / (precision + recall),
    perLabel: [...perLabel.entries()]
      .map(([label, entry]) => ({
        label,
        truePositives: entry.tp,
        falsePositives: entry.fp,
        falseNegatives: entry.fn,
        precision: ratio(entry.tp, entry.tp + entry.fp),
        recall: ratio(entry.tp, entry.tp + entry.fn),
      }))
      .sort((left, right) => (left.label < right.label ? -1 : 1)),
    errors,
  }
}

/** Runs a predictor (any tier) over a gold set, one example at a time. */
export const runGoldSet = async <TExample extends GoldExample<string>>(
  examples: readonly TExample[],
  predict: (example: TExample) => Promise<readonly string[] | null>
) => {
  const predictions = new Map<string, readonly string[] | null>()
  for (const example of examples) predictions.set(example.id, await predict(example))
  return scoreMultiLabel(examples, predictions)
}

/** The measured quality promotion reads: precision on the scored (non-abstained) examples. */
export const extractorQualityOf = (input: {
  extractorVersion: string
  predicate: string
  score: GoldScore
}) =>
  input.score.precision === null
    ? null
    : {
        extractorVersion: input.extractorVersion,
        predicate: input.predicate,
        precision: input.score.precision,
        sampleSize: input.score.scored,
      }
