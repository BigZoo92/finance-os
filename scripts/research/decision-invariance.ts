#!/usr/bin/env bun
/**
 * Decision invariance study (docs/finance-os-intelligence/alphafabric/
 * qualification/03-decision-robustness.md). Runs the real `runMetaDecision`
 * on fixed fictional households at several scenario counts N and seeds, under
 * the plug-in rule (minimum gain or two Monte Carlo standard errors, the rule
 * before meta-engine 2.0) and the robust rule (parameter draws, plausible model
 * views, downside limit, explicit abstention), and reports whether a decision
 * changes with N. More simulations shrink the numerical error only: a decision
 * that flips from "do nothing" to "act" as N grows was bought with simulation
 * count, not with economic certainty.
 *
 * Deterministic: same arguments, same output (no clock, no randomness beyond
 * the seeds listed below).
 *
 * Usage:
 *   bun scripts/research/decision-invariance.ts \
 *     [--rules=plug_in,robust] [--ns=1000,5000,10000,50000,100000,200000] \
 *     [--seeds=1,2,3,4,5] [--fixtures=base,thin-margin,overweight-sale,model-disagreement] \
 *     [--quantile=0.1] [--report=path.md]
 */
import { writeFile } from 'node:fs/promises'
import { runMetaDecision } from '../../packages/finance-engine/src/decision/meta-engine/engine'
import {
  BASE_HOUSEHOLD,
  disagreeingModelViews,
  fixtureCoreInput,
  fixtureMetaInput,
  thinMarginMetaInput,
} from '../../packages/finance-engine/src/decision/meta-engine/fixtures'
import {
  DEFAULT_ROBUSTNESS_CONFIG,
  type MetaDecision,
  type MetaDecisionInput,
} from '../../packages/finance-engine/src/decision/meta-engine/types'

const argument = (name: string, fallback: string) =>
  process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback

const rules = argument('rules', 'plug_in,robust').split(',') as Array<'plug_in' | 'robust'>
const counts = argument('ns', '1000,5000,10000,50000,100000,200000').split(',').map(Number)
const seeds = argument('seeds', '1,2,3,4,5').split(',').map(Number)
const reportPath = argument('report', '')
const quantile = Number(argument('quantile', String(DEFAULT_ROBUSTNESS_CONFIG.quantile)))

type Fixture = {
  readonly id: string
  readonly description: string
  readonly input: MetaDecisionInput
}

const FIXTURES: readonly Fixture[] = [
  {
    id: 'base',
    description:
      'Ménage du test du moteur : 18 k€ de liquidités, PEA monde 40 k€, obligations 10 k€, aversion au risque implicite.',
    input: fixtureMetaInput(fixtureCoreInput()),
  },
  {
    id: 'thin-margin',
    description:
      'Livret A et LDDS pleins, 12,5 k€ sur le compte courant, aversion au risque déclarée γ = 4 : le meilleur placement ne rapporte que quelques dizaines d’euros d’équivalent certain.',
    input: thinMarginMetaInput(),
  },
  {
    id: 'overweight-sale',
    description:
      'PEA monde 90 k€ (plus-value latente 40 %) pour 5 k€ d’obligations : le cœur propose une vente de rééquilibrage.',
    input: fixtureMetaInput(
      fixtureCoreInput({
        ...BASE_HOUSEHOLD,
        currentEur: 12_000,
        livretAEur: 0,
        peaWorldEur: 90_000,
        peaWorldCostEur: 54_000,
        ctoBondsEur: 5_000,
      })
    ),
  },
  {
    id: 'model-disagreement',
    description:
      'Ménage de base ; un challenger préenregistré (SHADOW) prévoit −1 %/an d’excès sur les actions monde, un modèle non enregistré (NONE) +15 %/an.',
    input: fixtureMetaInput(fixtureCoreInput(), {
      modelViews: disagreeingModelViews(),
    }),
  },
]

const selectedFixtures = (() => {
  const wanted = argument('fixtures', '').split(',').filter(Boolean)
  return wanted.length === 0 ? FIXTURES : FIXTURES.filter(fixture => wanted.includes(fixture.id))
})()

type Outcome = {
  /** Chosen candidate kind per resource. */
  choice: Map<string, string>
  /** Best acting candidate per resource: its gain, error and threshold. */
  best: Map<
    string,
    {
      kind: string
      deltaCe: number
      stdErr: number
      threshold: number
      predictive: number | null
      robustLower: number | null
    }
  >
  abstentions: string[]
  milliseconds: number
}

const NO_ACTION = new Set(['DO_NOTHING', 'KEEP_CASH', 'HOLD'])

const run = (fixture: Fixture, rule: 'plug_in' | 'robust', count: number, seed: number) => {
  const started = performance.now()
  const decision: MetaDecision = runMetaDecision({
    ...fixture.input,
    config: {
      ...fixture.input.config,
      scenarioCount: count,
      seed,
      robustness: rule === 'robust' ? { ...DEFAULT_ROBUSTNESS_CONFIG, quantile } : null,
    },
  })
  const milliseconds = performance.now() - started
  const main = decision.horizons.length - 1
  const minimum = fixture.input.core.input.policy.minActionGainEur
  const multiplier = fixture.input.config.significanceMultiplier
  const outcome: Outcome = {
    choice: new Map(),
    best: new Map(),
    abstentions: (decision.abstentions ?? []).map(item => `${item.resource}:${item.code}`),
    milliseconds,
  }
  for (const candidate of decision.candidates) {
    if (candidate.kind === 'DO_NOTHING') continue
    if (candidate.status === 'selected') outcome.choice.set(candidate.resource, candidate.kind)
    if (NO_ACTION.has(candidate.kind) || candidate.status === 'infeasible') continue
    const metrics = candidate.metrics[main]
    if (!metrics) continue
    const ranking = candidate.robustness?.predictiveDeltaCeEur ?? metrics.deltaCeEur
    const current = outcome.best.get(candidate.resource)
    const currentRanking = current ? (current.predictive ?? current.deltaCe) : null
    if (currentRanking !== null && currentRanking >= ranking) continue
    outcome.best.set(candidate.resource, {
      kind: candidate.kind,
      deltaCe: metrics.deltaCeEur,
      stdErr: metrics.deltaCeStdErrEur,
      threshold:
        candidate.robustness?.thresholdEur ??
        Math.max(minimum, multiplier * metrics.deltaCeStdErrEur),
      predictive: candidate.robustness?.predictiveDeltaCeEur ?? null,
      robustLower: candidate.robustness?.robustLowerEur ?? null,
    })
  }
  return outcome
}

const euros = (value: number) => `${value >= 0 ? '' : '−'}${Math.abs(Math.round(value))}`
const mean = (values: readonly number[]) =>
  values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length)

const lines: string[] = []
const print = (line = '') => {
  lines.push(line)
  console.log(line)
}

print(`# Decision invariance (meta engine, seeds ${seeds.join(', ')})`)
print()
print(
  `Scenario counts: ${counts.join(', ')}. Robust quantile: ${quantile}. Gains are certainty-equivalent euros at the 1-year horizon over doing nothing.`
)
const verdicts: string[] = [
  '| fixture | rule | resource | acting seeds by N | choices identical across N | drift toward acting |',
  '|---|---|---|---|---|---|',
]
for (const fixture of selectedFixtures) {
  print()
  print(`## ${fixture.id}`)
  print()
  print(fixture.description)
  for (const rule of rules) {
    const outcomes = counts.map(count => seeds.map(seed => run(fixture, rule, count, seed)))
    const resources: string[] = [
      ...new Set<string>(outcomes.flat().flatMap(outcome => [...outcome.choice.keys()])),
    ].sort((left, right) => left.localeCompare(right))
    print()
    print(`### ${rule === 'robust' ? 'Robust rule (meta-engine 2.0)' : 'Plug-in rule (before)'}`)
    for (const resource of resources) {
      print()
      print(`Resource \`${resource}\``)
      print()
      print(
        '| N | choice (seeds) | best acting option | ΔCE plug-in (mean) | MC s.e. | predictive ΔCE | robust lower | threshold | abstentions | ms/run |'
      )
      print('|---:|---|---|---:|---:|---:|---:|---:|---|---:|')
      const modal: string[] = []
      const acting: number[] = []
      counts.forEach((count, index) => {
        const runs = outcomes[index] as Outcome[]
        acting.push(
          runs.filter(outcome => !NO_ACTION.has(outcome.choice.get(resource) ?? 'HOLD')).length
        )
        const tally = new Map<string, number>()
        for (const outcome of runs) {
          const kind = outcome.choice.get(resource) ?? '—'
          tally.set(kind, (tally.get(kind) ?? 0) + 1)
        }
        const choice = [...tally.entries()]
          .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
          .map(([kind, seen]) => `${kind} ${seen}/${runs.length}`)
          .join(', ')
        modal.push(choice)
        const best = runs.flatMap(outcome => {
          const value = outcome.best.get(resource)
          return value ? [value] : []
        })
        const kinds = [...new Set(best.map(item => item.kind))].join('/')
        const predictive = best.flatMap(item => (item.predictive === null ? [] : [item.predictive]))
        const lower = best.flatMap(item => (item.robustLower === null ? [] : [item.robustLower]))
        const abstained = runs.filter(outcome =>
          outcome.abstentions.some(item => item.startsWith(`${resource}:`))
        ).length
        const codes = [
          ...new Set(
            runs.flatMap(outcome =>
              outcome.abstentions
                .filter(item => item.startsWith(`${resource}:`))
                .map(item => item.slice(resource.length + 1))
            )
          ),
        ].join(', ')
        print(
          `| ${count.toLocaleString('en-US')} | ${choice} | ${kinds || '—'} | ${best.length ? euros(mean(best.map(item => item.deltaCe))) : '—'} | ${best.length ? mean(best.map(item => item.stdErr)).toFixed(1) : '—'} | ${predictive.length ? euros(mean(predictive)) : '—'} | ${lower.length ? euros(mean(lower)) : '—'} | ${best.length ? euros(mean(best.map(item => item.threshold))) : '—'} | ${abstained ? `${abstained}/${runs.length} ${codes}` : '—'} | ${Math.round(mean(runs.map(outcome => outcome.milliseconds)))} |`
        )
      })
      // Per seed: the same choice at every N?
      const identical = seeds.filter((_, seed) =>
        counts.every(
          (__, index) =>
            (outcomes[index] as Outcome[])[seed]?.choice.get(resource) ===
            (outcomes[0] as Outcome[])[seed]?.choice.get(resource)
        )
      ).length
      const drift = (acting.at(-1) ?? 0) - (acting[0] ?? 0)
      verdicts.push(
        `| ${fixture.id} | ${rule} | \`${resource}\` | ${acting.map(value => `${value}/${seeds.length}`).join(' → ')} | ${identical}/${seeds.length} seeds | ${drift > 0 ? `**+${drift}**` : drift < 0 ? String(drift) : '0'} |`
      )
    }
  }
}
print()
print('## Summary')
print()
print(
  `Acting seeds: seeds whose choice for the resource is an action (not keep cash / hold) at each N (${counts.join(' → ')}). A positive drift means simulations alone turned "do nothing" into "act".`
)
print()
for (const verdict of verdicts) print(verdict)

if (reportPath) await writeFile(reportPath, `${lines.join('\n')}\n`)
