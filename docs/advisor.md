# AI Advisor and temporal knowledge

The Advisor explains and challenges deterministic finance outputs. It is advisory-only and cannot trade, transfer, rebalance, or mutate provider accounts.

## Authority stack

1. Normalized transactions, positions, market/news/provider snapshots, and deterministic fixtures are input evidence.
2. `packages/finance-engine` produces deterministic calculations and remains the numeric source of truth.
3. The temporal knowledge service stores derived entities/relations, provenance, validity, recency, and contradictions.
4. `packages/ai` plus the API Advisor domain orchestrate model calls, costs, run status, evals, and safe output.
5. UI presents recommendations with assumptions, confidence, freshness, and evidence—not certainty.

## Demo and admin

Demo uses deterministic Advisor and graph fixtures only: no database, model, provider, knowledge-service, or quant-service call. Admin may call configured internal/provider services behind the admin session; explicitly guarded server-to-server orchestration routes may instead accept `PRIVATE_ACCESS_TOKEN`. Knowledge and quant services remain isolated on the internal network and do not implement signed-token authentication.

If a model, graph, market source, or internal service fails, deterministic calculations remain available and the response reports degraded evidence. Never fabricate citations or silently substitute model values for missing finance-engine output.

## Temporal knowledge contract

The graph is internal derived memory, not a transaction source. Records retain source, observed time, valid-from/to, supersession, confidence, retrieval recency, and contradiction history. Retrieval results must be traceable back to evidence and may challenge an old conclusion.

Knowledge and prompts use the minimum redacted bundle. Raw provider payloads, credentials, session values, and unnecessary personal detail never enter prompts or logs.

## World knowledge graph

The assertion journal (PostgreSQL) holds three partitions under ontology `world-1` (`packages/finance-engine/src/knowledge`): `household` (ledger and decisions), `world` (authoritative or deterministic statements), and `research` (the quarantine). Every statement is checked by `validateAssertion` before it is journaled; a database constraint keeps a model extraction out of `world` unless it is a promotion.

The worker pipeline (`apps/worker/src/knowledge`, behind `KNOWLEDGE_PIPELINE_ENABLED`) runs, on the durable queue:

1. **World seed**: dated, licence-clean statements (GLEIF, SEC, EIA, ISO code lists, the curated research universe), each from an episode dated when its source was public. Applying it again writes nothing. No index weight is seeded: the factsheets that publish them forbid storing them.
2. **Capture**: SEC filings of the watchlist (only with `SEC_EDGAR_USER_AGENT`) and stored news become content-addressed raw episodes; same content, same episode. Each episode carries an independence fingerprint (`knowledge/independence.ts`, stored in `graph_episode.independence`): publisher or media group, canonical URL, origins its text names (wire datelines, press-release distributors, "according to <outlet>", company statements, SEC filings, links) and MinHash signatures of its text. The independence group is the registrant, or for news the origin of the copy (a Reuters dateline on any domain is `news:reuters`), never just the domain carrying it.
3. **Extraction** through the model router of `packages/ai/src/extraction`: deterministic extractors first (8-K items and periodic reports become `Event -AFFECTS-> registrant` in `world`, method `parser`), then the cheap, medium or frontier tier chosen per task and document. Every call goes through the extraction cache (document hash, task, extractor version, schema version, model) and is logged with tokens, latency, cost estimate and cache hit. Model claims carry a verbatim evidence span and enter `research` only, as `REPORTED_CLAIM`. Without a model key a tier answers `not_configured` and nothing is written. Each mention is resolved against the entity registry; ambiguous or conflicting mentions are quarantined and recorded (`kg_mention`), never merged.
4. **Promotion**: `decidePromotion` promotes a research claim to `world` (a new version, `confidence_method = 'promotion:corroboration-v2'`) only when at least two independence clusters state it, no contradiction is open, and the extractor's precision on that predicate was measured on a gold set of at least 30 examples; an authoritative statement that contradicts it retracts it. Sources sharing a group or an origin key, or whose texts (word 3-shingles, content words) or headlines are near duplicates, are one cluster: a syndicated wire story, a lightly edited copy, a republished press release, an article relaying another outlet and two titles of one media group never corroborate each other. A news source without a fingerprint, or an aggregator item whose origin cannot be resolved, never counts. Statements promoted under `corroboration-v1` (domain-level independence) keep their version; the rule name tells them apart. A retraction cascades invalidations over `kg_dependency`; history is never edited. A model may flag a contradiction, never decide one.

The Neo4j projection carries every partition, the numeric measure and the public time of each edge. Readers answer "as recorded by Finance-OS at T" (default) or "as publicly known at T", exclude `research` unless asked, and add household look-through (Account → Instrument → index or exposure → country, industry, company, commodity) and event-to-portfolio propagation (Event → affected entity → … → held instrument), both weighted over 2 to 4 statements. A missing weight makes a path's weight unknown, never zero. An edge recorded or published after T never answers a question asked at T. A filing's public time is its EDGAR acceptance, read so that it is never earlier than possible (`secAcceptanceToInstant`); a filing re-captured with a corrected time is restated as a new version, and a version that only re-dates its predecessor leaves that predecessor no public interval (projector version 2), so a corrected, too-early time never answers on the public clock.

## Advisor workflow

The dashboard domain under `apps/api/src/routes/dashboard/domain/advisor/` builds bundles, runs deterministic and optional model stages, records runs/costs, and exposes daily brief, decision journal, replay, post-mortem, learning, and manual refresh/orchestration surfaces. Provider/data-quality status narrows recommendations when evidence is stale or incomplete.

Manual orchestration is guarded and locked; it must not turn ordinary read routes into provider refresh triggers.

## One source of recommendations

Every surface reads the same stored decision episodes (`/dashboard/intelligence/*`); no channel computes its own recommendation. The legacy channels (investment action plan, daily advisor recommendation run and its challenger confidence adjustment, legacy decision journal writes) are retired behind `LEGACY_ADVISOR_RECOMMENDATIONS_ENABLED` (off by default, see `docs/configuration.md`). Their tables and history stay readable and are marked `superseded`; nothing is dropped, and the post-mortem may still review historical `ai_recommendation` rows without creating new ones. Owner answers to current recommendations go to `POST /dashboard/intelligence/recommendations/:id/response`.

The advisor chat is grounded on the latest stored decision episode, read through the decision system's own use case: headline, recommendations (action, wrapper, deterministic summary and reasons, status), capital including the investable amount, withdrawn recommendations and data-quality issues. Account names and ids are not sent to the model, and the whole context is labelled as data, never instructions. The model only restates and explains: it writes no amount, probability, forecast, risk limit, tax figure, order or final decision of its own. Before an answer is shown, every figure in it must appear in the episode (display rounding allowed), links and promises are rejected, citations are kept only for the episode and its recommendation ids with the engine's labels, and simulations whose figures are not in the episode are dropped. A rejected or missing model answer is replaced by the deterministic answer read from the same episode (for example the investable amount, or "non calculable" when the episode has none). Demo answers deterministically from the demo episode.

## Decision surfaces and evidence

The Investments, Performance and monthly report contracts (`packages/api-contract/src/intelligence.ts`) read the stored episodes and the alpha registries; nothing is rescored for display. The Investments view carries `meta`, the meta engine's comparison as recorded in `decision.meta` (evidence level and statement, risk aversion and its source, plan and doing-nothing metrics per horizon, every candidate per resource with status, ΔCE ± Monte Carlo standard error, its robustness under parameter and model uncertainty (predictive gain, 10–90 % range, worst plausible model, pessimistic CVaR, threshold and binding constraint), CVaR 95 %, probability of loss, fees, taxes and reason, the selection rule and the explicit abstentions, forecast sources, data issues, and the frozen context: regime, models, evidence standings, promoted strategies), or `null` when the Wealth Core decided alone. The performance view adds `evidence` (alpha status: no alpha until a pre-registered gate says PROMOTE on prospective evidence), `portfolio` (latest counterfactual run per arm with the months behind every figure and bootstrap intervals on active returns), `marketForecasts` (scores, effective counts, Wilson coverage, PIT and calibration per model and horizon over the last 365 days of resolutions), `research` (trials, gate verdicts with their checks, model status history, regime) and `shadow` (scoreboards of rejected alternatives at each decision horizon with the engine's sign test). The monthly report adds `alpha`, `calibration`, `signals` and `nextMonth`. Every statistic comes from `finance-engine/evaluation` or `finance-engine/counterfactual`. Demo computes the same views from fictional rows (the October decision through the real meta engine, a fictional year of weekly forecasts judged by the real pre-registered gates); admin reads the registries and never falls back to the demo, empty registries giving empty sections.

## Evals and learning

Evals are deterministic review gates for grounding, causal claims, strategy quality, risk calibration, and execution vocabulary. Run them with:

```text
pnpm evals:run
pnpm evals:run -- --strict
```

Learning-loop artifacts and fine-tuning readiness are evidence about quality, not permission to self-modify prompts or enable fine-tuning automatically. Human review and versioned prompt/eval changes remain required.

## Trading Lab

`apps/quant-service` and the Trading Lab route run research scenarios/backtests over declared datasets, assumptions, fees, spread, slippage, and walk-forward boundaries. Results are hypothetical analytics. They do not create signals for live execution and never receive brokerage mutation credentials.

## Verification

Cover deterministic replay, demo isolation, service outage, stale and contradictory evidence, provenance rendering, prompt redaction, cost capture, execution-language rejection, and data-quality gating. Knowledge-service local details remain in `apps/knowledge-service/README.md`; the quant-service contract remains in its code and tests.
