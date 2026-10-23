#!/usr/bin/env bun
/**
 * The language-model planner of the GraphRAG engine, measured against the frozen template
 * planner on the world seed. One model call per question (task `graph_query_plan` through the
 * model router: cache, budget gate, cost log); the proposed plan is validated against the
 * ontology and the entity catalogue before it runs, and an invalid plan is an abstention.
 *
 * Sets: `dev` is the in-sample gold set (23 questions, the only one used while writing the
 * prompt); `final` is the 10 held-out phrasings and the untouched set (19 questions, frozen in
 * commit e4aee19 before any planner ran on it), run once with the prompt frozen.
 *
 * Usage (the key comes from an env file and is never printed):
 *   bun --env-file=<.env with AI_ANTHROPIC_API_KEY> scripts/research/graphrag-planner.ts \
 *     --set=dev|final --state=<dir> [--budget-usd=2] [--report=path.json]
 *
 * `--state` keeps the call cache and the spend ledger between runs: a rerun of the same questions
 * costs nothing, and the budget is a hard cap over every run sharing the directory.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { buildWorldSeed } from '../../apps/worker/src/knowledge/world-seed/build'
import { retrievalWorldOf } from '../../apps/worker/src/knowledge/world-seed/retrieval-world'
import {
  createModelRouter,
  DEFAULT_TIER_MODELS,
  type ExtractionCacheStore,
  type GraphQueryPlanProposal,
} from '../../packages/ai/src/extraction'
import { createAnthropicMessagesClient } from '../../packages/ai/src/providers'
import { canonicalJson, sha256Hex } from '../../packages/db/src/ledger/canonical'
import {
  entityCatalogOf,
  MODEL_PLANNER_VERSION,
  plannerDocumentText,
  plannerFromPlans,
  RETRIEVAL_GOLD_SET,
  RETRIEVAL_HELD_OUT_SET,
  RETRIEVAL_UNTOUCHED_SET,
  RETRIEVAL_UNTOUCHED_SET_VERSION,
  runRetrievalBenchmark,
  summarizeRetrieval,
  validateGraphQueryPlan,
  type GoldQuestion,
  type GraphQueryPlan,
} from '../../packages/finance-engine/src/knowledge'

const argument = (name: string, fallback: string) =>
  process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback

const set = argument('set', '')
const stateDir = argument('state', '')
const budgetUsd = Number(argument('budget-usd', '2'))
const reportPath = argument('report', '')
const apiKey = process.env.AI_ANTHROPIC_API_KEY ?? ''
if ((set !== 'dev' && set !== 'final') || !stateDir || !(budgetUsd > 0)) {
  console.error('usage: --set=dev|final --state=<dir> [--budget-usd=2] [--report=path.json]')
  process.exit(2)
}
if (!apiKey) {
  console.error('AI_ANTHROPIC_API_KEY is required (from an env file; never printed)')
  process.exit(2)
}

type CallRecord = {
  at: string
  task: string
  modelId: string
  inputTokens: number
  outputTokens: number
  latencyMs: number
  costUsd: number
  cacheHit: boolean
  outcome: string
}

await mkdir(stateDir, { recursive: true })
const cachePath = join(stateDir, 'planner-cache.json')
const ledgerPath = join(stateDir, 'planner-spend.json')
const readJson = async <T>(path: string, fallback: T): Promise<T> => {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T
  } catch {
    return fallback
  }
}
const cacheEntries = await readJson<
  Record<string, { output: unknown; status: 'ok' | 'invalid' | 'refused' }>
>(cachePath, {})
const ledger = await readJson<CallRecord[]>(ledgerPath, [])
const runCalls: CallRecord[] = []
const spent = () => ledger.reduce((sum, call) => sum + call.costUsd, 0)
// Room for one more call at the largest cost seen (at least 5 cents) under the cap.
const margin = () => Math.max(0.05, ...ledger.map(call => call.costUsd))

const cache: ExtractionCacheStore = {
  keyOf: input => sha256Hex(canonicalJson(input)),
  get: async key => cacheEntries[key] ?? null,
  put: async input => {
    const { tier: _tier, output, status, ...key } = input
    cacheEntries[sha256Hex(canonicalJson(key))] = { output, status }
    await writeFile(cachePath, JSON.stringify(cacheEntries))
  },
  logCall: async input => {
    const record: CallRecord = {
      at: new Date().toISOString(),
      task: input.task,
      modelId: input.modelId,
      inputTokens: input.inputTokens,
      outputTokens: input.outputTokens,
      latencyMs: input.latencyMs,
      costUsd: input.costUsd,
      cacheHit: input.cacheHit,
      outcome: input.outcome,
    }
    runCalls.push(record)
    if (!record.cacheHit) {
      ledger.push(record)
      await writeFile(ledgerPath, JSON.stringify(ledger, null, 2))
    }
  },
}

const model = DEFAULT_TIER_MODELS.anthropic.medium
const router = createModelRouter({
  cache,
  tiers: {
    medium: { provider: 'anthropic', model, client: createAnthropicMessagesClient({ apiKey }) },
  },
  budget: async () =>
    spent() + margin() > budgetUsd
      ? { blocked: true, reasons: [`spent ${spent().toFixed(4)} USD of the ${budgetUsd} USD cap`] }
      : { blocked: false, reasons: [] },
})

const world = retrievalWorldOf(buildWorldSeed())
const catalog = entityCatalogOf(world)
const sets: Array<{ name: string; questions: readonly GoldQuestion[] }> =
  set === 'dev'
    ? [{ name: 'gold (in-sample, development)', questions: RETRIEVAL_GOLD_SET }]
    : [
        { name: 'held-out (10 phrasings of 2026-10-22)', questions: RETRIEVAL_HELD_OUT_SET },
        {
          name: `untouched (${RETRIEVAL_UNTOUCHED_SET_VERSION})`,
          questions: RETRIEVAL_UNTOUCHED_SET,
        },
      ]

const report = []
for (const { name, questions } of sets) {
  const plans = new Map<string, GraphQueryPlan | null>()
  const proposals: Array<{
    id: string
    status: string
    abstained: boolean | null
    reason: string | null
    proposed: unknown
    validationErrors: readonly string[]
    accepted: boolean
  }> = []
  for (const question of questions) {
    const text = plannerDocumentText(world, question.question)
    const outcome = await router.extract<GraphQueryPlanProposal>(
      'graph_query_plan',
      { sha256: sha256Hex(text), kind: 'question', text },
      { requestId: `graphrag-planner-${question.id}` }
    )
    let plan: GraphQueryPlan | null = null
    let errors: readonly string[] = []
    if (outcome.status === 'ok' && !outcome.output.abstain) {
      const validation = validateGraphQueryPlan(outcome.output.plan, catalog)
      if (validation.ok) plan = validation.plan
      else errors = validation.errors
    } else if (outcome.status === 'invalid') errors = outcome.errors
    plans.set(question.question, plan)
    proposals.push({
      id: question.id,
      status: outcome.status,
      abstained: outcome.status === 'ok' ? outcome.output.abstain : null,
      reason: outcome.status === 'ok' ? outcome.output.reason : null,
      proposed: outcome.status === 'ok' ? outcome.output.plan : null,
      validationErrors: errors,
      accepted: plan !== null,
    })
  }
  const model = runRetrievalBenchmark(world, questions, { k: 10, planner: plannerFromPlans(plans) })
  const templates = runRetrievalBenchmark(world, questions, { k: 10 })
  const rowOf = (results: typeof model, id: string, engine: string) =>
    results.find(row => row.id === id && row.engine === engine)
  report.push({
    set: name,
    questions: questions.length,
    summary: {
      modelPlanner: summarizeRetrieval(model),
      templatePlanner: summarizeRetrieval(templates),
    },
    perQuestion: questions.map(question => ({
      id: question.id,
      category: question.category,
      gold: question.answers,
      ...proposals.find(item => item.id === question.id),
      modelGraph: rowOf(model, question.id, 'graph'),
      modelRouter: rowOf(model, question.id, 'router'),
      templateGraph: rowOf(templates, question.id, 'graph'),
      ragDated: rowOf(templates, question.id, 'rag_dated'),
    })),
  })
}

const billed = runCalls.filter(call => !call.cacheHit)
const result = {
  plannerVersion: MODEL_PLANNER_VERSION,
  model,
  set,
  report,
  cost: {
    calls: runCalls.length,
    billedCalls: billed.length,
    cacheHits: runCalls.length - billed.length,
    inputTokens: billed.reduce((sum, call) => sum + call.inputTokens, 0),
    outputTokens: billed.reduce((sum, call) => sum + call.outputTokens, 0),
    runUsd: billed.reduce((sum, call) => sum + call.costUsd, 0),
    totalUsdAllRuns: spent(),
    budgetUsd,
    p50LatencyMs:
      billed.map(call => call.latencyMs).toSorted((a, b) => a - b)[Math.floor(billed.length / 2)] ??
      null,
    outcomes: Object.fromEntries(
      [...new Set(runCalls.map(call => call.outcome))].map(outcome => [
        outcome,
        runCalls.filter(call => call.outcome === outcome).length,
      ])
    ),
  },
}
const json = JSON.stringify(result, null, 2)
console.log(json)
if (reportPath) await writeFile(reportPath, `${json}\n`)
