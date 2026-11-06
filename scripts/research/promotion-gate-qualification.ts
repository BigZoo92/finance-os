#!/usr/bin/env bun
/**
 * Promotion-gate qualification (SYNTHETIC simulations; no database, no network).
 * See docs/finance-os-intelligence/alphafabric/qualification/02-promotion-gates.md.
 *
 * Run a shard (experiments j ≡ shard mod shards; seeds are paired across rules):
 *   bun scripts/research/promotion-gate-qualification.ts run \
 *     --scenarios all|power|<id,id> --rules legacy,ledger --experiments 10000 \
 *     --shard 0/4 --out results/shard-0.json
 * Merge shards into the report's tables (French, Wilson 95 % intervals):
 *   bun scripts/research/promotion-gate-qualification.ts merge results/*.json
 */
import { wilsonInterval } from '../../packages/finance-engine/src/evaluation/calibration'
import { HORIZON_SPECS } from '../../packages/finance-engine/src/evaluation/qualification/dgp'
import {
  meanStructuralDifference,
  POWER_SCENARIOS,
  SCENARIOS,
  type RuleKind,
  type Scenario,
} from '../../packages/finance-engine/src/evaluation/qualification/scenarios'

type RuleTally = {
  experiments: number
  familyPromoted: number
  /** Σ of the sealed levels of the family's registrations, summed over experiments. */
  alphaSum: number
  registrations: number
  perLabel: Record<string, { promoted: number; runs: number; alpha: number }>
  ms: number
}
type Output = {
  scenarios: Record<
    string,
    { title: string; kind: Scenario['kind']; rules: Record<string, RuleTally> }
  >
}

const argument = (name: string, fallback?: string) => {
  const index = process.argv.indexOf(`--${name}`)
  return index >= 0 ? process.argv[index + 1] : fallback
}

const ALL = [...SCENARIOS, ...POWER_SCENARIOS]
const emptyTally = (): RuleTally => ({
  experiments: 0,
  familyPromoted: 0,
  alphaSum: 0,
  registrations: 0,
  perLabel: {},
  ms: 0,
})

const run = async () => {
  const selection = argument('scenarios', 'all') as string
  const chosen =
    selection === 'all'
      ? SCENARIOS
      : selection === 'power'
        ? POWER_SCENARIOS
        : ALL.filter(scenario => selection.split(',').includes(scenario.id))
  const rules = (argument('rules', 'legacy,ledger') as string).split(',') as RuleKind[]
  const experiments = Number(argument('experiments', '1000'))
  const [shard, shards] = (argument('shard', '0/1') as string).split('/').map(Number) as [
    number,
    number,
  ]
  const output: Output = { scenarios: {} }
  for (const scenario of chosen) {
    const scenarioIndex = ALL.indexOf(scenario)
    const entry = {
      title: scenario.title,
      kind: scenario.kind,
      rules: {} as Record<string, RuleTally>,
    }
    output.scenarios[scenario.id] = entry
    for (const rule of rules) {
      const tally = emptyTally()
      const started = performance.now()
      for (let index = shard; index < experiments; index += shards) {
        const result = scenario.run(1_000_003 * (scenarioIndex + 1) + index + 1, rule)
        tally.experiments += 1
        tally.registrations += result.registrations.length
        if (result.registrations.some(row => row.promoted)) tally.familyPromoted += 1
        for (const row of result.registrations) {
          tally.alphaSum += row.alpha
          const label = (tally.perLabel[row.label] ??= { promoted: 0, runs: 0, alpha: row.alpha })
          label.runs += 1
          if (row.promoted) label.promoted += 1
        }
      }
      tally.ms = performance.now() - started
      entry.rules[rule] = tally
      console.error(
        `${scenario.id} ${rule}: ${tally.familyPromoted}/${tally.experiments} in ${(tally.ms / 1000).toFixed(1)} s`
      )
    }
  }
  const out = argument('out')
  if (out) await Bun.write(out, JSON.stringify(output))
  else console.log(JSON.stringify(output))
}

const fr = (value: number, digits: number) => value.toFixed(digits).replace('.', ',')
const pct = (value: number) => `${fr(100 * value, value < 0.01 ? 3 : 2)} %`
const rate = (tally: RuleTally | undefined) => {
  if (!tally || tally.experiments === 0) return 'non lancé'
  const { lower, upper } = wilsonInterval({
    successes: tally.familyPromoted,
    trials: tally.experiments,
  })
  return `**${pct(tally.familyPromoted / tally.experiments)}** [${pct(lower)} ; ${pct(upper)}]`
}

const TESTS: Array<[string, string]> = [
  ['t05_7d_gaussian', '7 jours, chocs gaussiens'],
  ['t05_30d_gaussian', '30 jours, chocs gaussiens'],
  ['t05_21s_gaussian', '21 séances (calendrier actions), gaussiens'],
  ['t05_7d_t3', '7 jours, Student t3'],
  ['t05_7d_garch', '7 jours, GARCH (grappes)'],
  ['t05_7d_left_skew', '7 jours, asymétrie à gauche'],
  ['t05_7d_rare_loss', '7 jours, perte rare (−7 à 2 %)'],
  ['t05_7d_narrow', '7 jours structurel, modèle 15 % plus étroit'],
  ['t05_30d_narrow', '30 jours structurel, modèle 15 % plus étroit'],
  ['t05_21s_wide_equity', '21 séances structurel, 8 actions ρ = 0,8, modèle 20 % plus large'],
  ['t005_7d_gaussian', '7 jours, gaussiens, **α = 0,005**'],
  ['t005_7d_left_skew', '7 jours, asymétrie à gauche, **α = 0,005**'],
  ['t005_7d_narrow', '7 jours structurel étroit, **α = 0,005**'],
]
const FAMILIES: Array<[string, string]> = [
  ['interior_7d', 'Une inscription 7 jours, nulle intérieure (E[d] < δ)'],
  ['pre_data_amendment', 'Inscription amendée avant données (7 jours)'],
  ['selection_best_of_20', 'Sélection de recherche : meilleure de 20 variantes'],
  ['overfit_best_of_200', 'Challenger sur-ajusté : meilleure de 200 variantes'],
  ['horizons_one_model', 'Un modèle à 7, 30, 90 et 365 jours, même marché'],
  ['catalog_families', 'Catalogue : 7 modèles × 4 horizons inscrits ensemble'],
  ['learning_loop_20y', 'Boucle d’apprentissage, 20 ans, re-proposition après chaque REJECT'],
]

const merge = async () => {
  const merged: Output = { scenarios: {} }
  for (const file of process.argv.slice(3).filter(path => path.endsWith('.json'))) {
    const part = (await Bun.file(file).json()) as Output
    for (const [id, scenario] of Object.entries(part.scenarios)) {
      const target = (merged.scenarios[id] ??= {
        title: scenario.title,
        kind: scenario.kind,
        rules: {},
      })
      for (const [rule, tally] of Object.entries(scenario.rules)) {
        const into = (target.rules[rule] ??= emptyTally())
        into.experiments += tally.experiments
        into.familyPromoted += tally.familyPromoted
        into.alphaSum += tally.alphaSum
        into.registrations += tally.registrations
        into.ms += tally.ms
        for (const [label, row] of Object.entries(tally.perLabel)) {
          const sum = (into.perLabel[label] ??= { promoted: 0, runs: 0, alpha: row.alpha })
          sum.promoted += row.promoted
          sum.runs += row.runs
        }
      }
    }
  }
  const scenario = (id: string) => merged.scenarios[id]
  const cpu = Object.values(merged.scenarios).reduce(
    (total, row) => total + Object.values(row.rules).reduce((sum, tally) => sum + tally.ms, 0),
    0
  )
  console.log(`Temps CPU total des fragments : ${fr(cpu / 60_000, 1)} min\n`)
  console.log(
    '**Taille d’un test seul, au même niveau** (α = 0,05 sauf mention ; une inscription, toute sa vie, évaluation quotidienne) :\n'
  )
  console.log(
    '| Processus (synthétique) | n | Ancien test : paliers DM-HLN OU e-process | Nouveau test : e-process à bornes prévisibles |'
  )
  console.log('|---|---:|---|---|')
  for (const [id, label] of TESTS) {
    const row = scenario(id)
    if (!row) continue
    console.log(
      `| ${label} | ${row.rules.legacy?.experiments ?? 0} | ${rate(row.rules.legacy)} | ${rate(row.rules.ledger)} |`
    )
  }
  console.log(
    '\n**Règles de production, taux familial** (au moins une inscription promue à tort) :\n'
  )
  console.log(
    '| Scénario (synthétique) | n | Inscriptions par expérience | Ancienne règle : Σα scellé | Ancienne règle : taux familial | Nouvelle règle : Σα scellé | Nouvelle règle : taux familial |'
  )
  console.log('|---|---:|---:|---:|---|---:|---|')
  const perExperiment = (tally: RuleTally | undefined) =>
    tally && tally.experiments > 0 ? fr(tally.registrations / tally.experiments, 1) : '—'
  const sum = (tally: RuleTally | undefined) =>
    tally && tally.experiments > 0 ? fr(tally.alphaSum / tally.experiments, 4) : '—'
  for (const [id, label] of FAMILIES) {
    const row = scenario(id)
    if (!row) continue
    const { legacy, ledger } = row.rules
    console.log(
      `| ${label} | ${legacy?.experiments ?? 0} | ${perExperiment(legacy)} | ${sum(legacy)} | ${rate(legacy)} | ${sum(ledger)} | ${rate(ledger)} |`
    )
  }
  const power = Object.entries(merged.scenarios).filter(([, row]) => row.kind === 'power')
  if (power.length > 0) {
    console.log(
      '\n**Puissance** (le modèle est vraiment meilleur ; probabilité de promotion avant la règle d’arrêt) :\n'
    )
    console.log(
      '| Horizon | Spread de la référence | E[d] simulé | Ancienne règle (α = 0,01) | Nouvelle, créneau 1 (α = 0,0015) | Nouvelle, créneau 8 (α = 0,0010) | Nouvelle, créneau 28 (α = 0,0004) |'
    )
    console.log('|---|---:|---:|---|---|---|---|')
    const groups = new Map<string, Record<number, Output['scenarios'][string]>>()
    for (const [id, row] of power) {
      const [, label, bias, slot] = /^power_(\w+?)_bias([\d.]+)_slot(\d+)$/.exec(id) ?? []
      const key = `${label}|${bias}`
      const group = groups.get(key) ?? {}
      group[Number(slot)] = row
      groups.set(key, group)
    }
    for (const [key, group] of groups) {
      const [label, bias] = key.split('|') as [string, string]
      const edge = meanStructuralDifference({
        horizon: HORIZON_SPECS[label as keyof typeof HORIZON_SPECS],
        model: { kind: 'oracle' },
        referenceBias: Number(bias),
        seed: 777,
        sessions: 40_000,
      })
      console.log(
        `| ${label} | ×${fr(Number(bias), 2)} | ${fr(edge, 4)} | ${rate(group[1]?.rules.legacy)} | ${rate(group[1]?.rules.ledger)} | ${rate(group[8]?.rules.ledger)} | ${rate(group[28]?.rules.ledger)} |`
      )
    }
  }
  const details = argument('details')
  if (details) await Bun.write(details, JSON.stringify(merged, null, 1))
}

if (process.argv[2] === 'merge') await merge()
else await run()
