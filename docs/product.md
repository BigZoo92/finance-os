# Product and safety boundaries

Finance-OS is an advisory, read-only personal cockpit. It organizes financial data and analysis for one owner; it is not a bank, broker, robo-advisor, or multi-tenant platform.

## Main surfaces

| Area | Current role |
|---|---|
| Cockpit | Net worth, expense structure, alerts, commitments, high-level status, and the open actions of the current decision |
| Expenses | Transaction exploration, categorization, enrichment, recurring costs, budgets |
| Assets | Asset/position views, valuation, external investment snapshots |
| Investments | Decision first: verdict, actions per account, explanations, decision history and owner responses, then observed performance and positions; sub-pages for the monthly report, forecasting performance, Flash, simulated execution, the household graph explorer, and decision settings (household, policy, instrument classes) |
| Goals | Personal financial goals and progress |
| Radar | Monitored markets, deterministic market signals, dated events, and freshness around the D3 Signal Field. Radar observes and never recommends |
| Social Intelligence | Source library: who Finance-OS listens to (identity, tags, light status). Source management is Admin-only |
| Integrations | Powens connection lifecycle plus read-only IBKR/Binance status and provider-owned sync |
| Advisor | Pointer to the current decision (verdict, open actions), with the legacy investment plan and decision journal kept read-only as history |
| Chat | Focused conversation grounded on the latest decision episode, with citations that open the decision, caveats, and a deterministic-answer label |
| Mémoire | Immersive temporal memory map for concepts, evidence, and relationships |
| Coûts | Fixed infrastructure estimates plus measured Social/X and Advisor spend, with provenance and partial coverage |
| Santé | Human provider health, freshness, valuation coverage, and actionable recovery links |
| Orchestration | Manual job runs, operation progress, recent results (retired legacy jobs shown as replaced, not failed), and Social/X maintenance tools |
| Laboratoire | Falsifiable hypotheses with calibration, versioned theses, and the opportunity log; isolated from every decision |
| Trading Lab | Research scenarios and backtests only |

The route tree under `apps/web/src/routes/` is the routing source of truth; `apps/web/src/components/shell/nav-items.ts` defines visible navigation.

Primary navigation follows the canonical Command Pixel route map: Cockpit, Argent (Dépenses, Patrimoine, Investissements, Objectifs), IA (Advisor, Chat, Mémoire), Radar, and Ops (Orchestration, Coûts, Intégrations, Santé, Admin mode only). Mobile uses Cockpit, Dépenses, Patrimoine, Advisor, and Plus (secondary destinations and Admin Ops entries). Nav visibility is not a security boundary; pages keep their own demo/admin handling.

Radar lives at `/radar` and Social Intelligence at `/social-intelligence`, a separate canonical screen of the Radar product area reached from Radar, the command palette, and the mobile Plus drawer; both are normal product destinations available in demo and admin. The legacy `/signaux`, `/signaux/marches`, `/marches`, and `/actualites` routes redirect permanently to `/radar`; `/signaux/social` and `/signaux/x-twitter` redirect to `/social-intelligence`.

Investissements (`/investissements`) leads with the current decision episode read from `/dashboard/intelligence/investments`: verdict, capital, actions per account, general and withdrawn recommendations, open Flash items, rejected candidates, risk gate, data quality, and provenance. Doing nothing is shown as a full decision, not an empty page. The decision history lists the episodes with the journal integrity check; `?decision=<episodeId>` opens one past episode as recorded, and the other search params keep the positions filters. Observed performance and the positions table follow the decision, with the engine's self-evaluation (no demonstrated predictive skill). Both modes read the same API: the demo decision is computed by the engine on fictional data, never by web fixtures, and an admin read that comes back in demo mode is refused rather than shown. Recording an owner response (done, modified, not followed, seen) and running a manual cycle are Admin-only; demo hides both controls and says so.

One source of recommendations: every surface reads the same stored decision episodes, and no web surface presents the retired legacy channels (investment action plan, daily advisor recommendations, legacy decision journal writes) as current. The cockpit counts the open recommendations of the current decision that ask the owner to act (from `/dashboard/intelligence/investments`, both modes) and links to Investissements; it never reads `/dashboard/advisor/recommendations`. Advisor (`/ia`) leads with the current decision (verdict, headline, open actions, link to Investissements) and shows the last stored plan and the legacy journal under "Historique (remplacé par le système de décision)", read-only. While the API marks the plan `superseded` (default), the page offers no plan refresh and no legacy profile editor. With the API rollback switch on, they come back inside the legacy section, and a `410 SUPERSEDED_BY_DECISION_SYSTEM` answer to a refresh says the plan is replaced and points to Investissements instead of an error. Owner answers are recorded only on the decision page. The chat cites the decision episode and its recommendations, each opening `/investissements?decision=<episodeId>`. An answer without a provider is labelled "Réponse déterministe", and simulations appear only when the API keeps some. Orchestration shows the `investment-action-plan` and `advisor-context` jobs skipped with reason `superseded` as "Remplacé", with a link to the decision instead of a run button. The demo registry no longer lists them.

Réglages de décision (`/investissements/reglages`, in the decision sub-navigation, no separate navigation entry) shows what the engine needs from the owner, each value with what it changes in the decision: the household profile from `/dashboard/intelligence/settings` (essential spending sets the safety buffer, and liquidity actions abstain until it is declared), the investment policy (core targets and bands, single-line cap, crypto budget, minimum gain, rationale, satellite fixed at 0; the default policy is shown as not approved), and the held instruments from `/dashboard/intelligence/instruments`, unclassified lines first and flagged since the engine proposes no allocation while material value is unclassified. Admin declares a new household version, approves a policy, or classifies an instrument; every write is a new append-only version validated against the shared contract, refreshes the settings, instruments, and decision reads, and applies from the next decision cycle, which the page offers to run. Demo shows the API demo settings read-only with one explanatory line and never calls a write; a failed admin read shows an unavailable state with a retry, never demo values.

The decision pages share a contextual sub-navigation under their header (Décision, Rapport, Performance, Flash, Simulation, Graphe, Réglages); none of them is a primary navigation entry. All of them read `/dashboard/intelligence/*` or `/dashboard/simulation/*` in both modes (demo computed by the API on fictional data), key their queries by mode, refuse a demo answer to an admin session where the payload carries its mode, and fail soft: a failed read shows an unavailable state with a retry, never demo values.

- Rapport (`/investissements/rapport`, `?month=YYYY-MM`, the API's current month when absent): the month's verdict, actions with deadline and amount (unknown amount stays "Montant inconnu"), withdrawn advice, wealth and its change, data points to check, and how the previous month's actions were followed. A month without a decision episode says so. The month picker moves by month without reading the clock.
- Performance (`/investissements/performance`): the skill verdict first ("Aucune compétence démontrée" until the pre-registered anytime-valid test crosses 1/α), then per forecast family both models (kind, registry status, hypothesis, issued, abstained, resolved, mean CRPS, 90 % coverage), the pre-registered test (rounds, e-value against its threshold, minimum effect, α, maximum duration, score rule) and recent months, the counterfactuals of past decisions (doing nothing against following everything: market effect only, coverage shown, null is "Non concluant", deltas in neutral ink), decision adherence, and the API notes. Averages are labelled indicative, never presented as proof. No chart: the tables carry the comparison without inviting a visual verdict.
- Flash (`/investissements/flash`): every recent alert with class, severity, state (emitted, held back with its reason, seen, acted, ignored, expired), creation date, deadline and a link to its episode (`/investissements?decision=<episodeId>`), plus the monthly attention budget.
- Simulation (`/investissements/simulation`): simulated execution only, and every state of the page says "Simulation : aucun ordre réel n’est jamais envoyé". It shows the kill switch, the simulator limits, the simulated orders (state, audit trail, filled quantity, reconciliation flag) and the shadow portfolio. Admin arms or trips the kill switch with a reason, proposes an order from an open buy or sell recommendation of the current decision (or by recommendation id, the API checks again), approves an order by sending that order's own canonical hash (displayed next to the action), and runs the simulator on an approved order. Demo reads the API's empty state and shows no control.
- Graphe (`/investissements/graphe`, also in the command palette): read-only explorer of the household temporal graph, a projection of the decision journal that no decision reads, from `/dashboard/intelligence/graph/*`. Every view is read as known at one instant: `?knownAt=` (a chosen calendar day is read at its end in Paris) or, when absent, the instant the API answered for, so no render reads the clock. It shows the projection status (lag, last verification snapshot, rebuild required), the household exposure per account (wrapper, venue with its authorization and evidence status, holdings with quantity and class, hypotheses flagged), the venues at risk (a venue without any authorization statement counts as unknown, never authorized) and the unclassified lines, one entity (`?entity=Type:id`, picked from a grouped searchable index or any entity link) with every statement version (change, known and valid times, epistemic status, method), its sources and its reach (`?hops=1..3`), and what changed over a window ending at the instant (`?days=7|30|90|365`, 30 by default; a truncated list says so). Quantities only, never amounts. A switched-off projection (admin status `enabled: false` or `503 GRAPH_PROJECTION_DISABLED`) or an unreachable graph (`503 GRAPH_UNAVAILABLE`) replaces the explorer with one state, a retry, and the reminder that decisions do not depend on the graph; an unknown entity says so.

Laboratoire (`/ia/laboratoire`) is the research lab of the decision system, placed with the other expert research route and reached from the command palette and the Performance page. Its isolation statement comes first on every state: the lab influences no decision, and its writes refresh the lab only. It shows the owner's hypotheses (probability, resolution date, status, outcome, Brier score) with their calibration against the 0.25 reference, versioned theses (assumptions, invalidation, catalysts, evidence for and against), and the opportunity log with reasons. Admin registers a hypothesis, resolves one only once its date has come (the client offers the action from that UTC day, after hydration), and adds a thesis; demo is read-only.

Ops uses four distinct canonical routes: `/couts` for cost visibility, `/sante` for system health, `/integrations` for provider lifecycle and provider-owned synchronization, and `/orchestration` for registered jobs and maintenance actions. The legacy `/ia/couts` route redirects permanently to `/couts`. Demo keeps all four routes deterministic and read-only.

Compatibility routes remain deliberately small and permanent for existing bookmarks: `/transactions` redirects to `/depenses`, `/memoire` and `/ia/memoire/graph` redirect to `/ia/memoire`, and `/ia/strategie-investissement` redirects to `/investissements`. `/ia/trading-lab` is an Admin-only expert research route and `/ia/laboratoire` a research route readable in demo, both available through the command palette, not primary navigation destinations. `/health`, `/healthz`, `/version`, and `/powens/callback` are service or integration routes rather than product navigation.

## Sources of truth

| Domain | Admin source | Demo source |
|---|---|---|
| Bank accounts/transactions | Powens-normalized PostgreSQL rows | deterministic dashboard fixtures |
| External investments | IBKR Flex and Binance read-only snapshot tables | deterministic external-investment fixtures |
| Markets/news/signals | provider cache/state and normalized tables | deterministic market/news fixtures |
| Goals/budgets/commitments | PostgreSQL domain tables | deterministic domain fixtures |
| Financial calculations | `packages/finance-engine` over normalized input | same engine or versioned expected fixtures |
| Investment decisions | append-only decision episodes and owner responses | API demo computed by the same engine on fictional data |
| Advisor chat | latest stored decision episode, model answer verified against it or deterministic answer | API demo decision episode, deterministic answer |
| Knowledge graph | internal derived service | deterministic graph fixtures |
| Household temporal graph | Neo4j projection of the append-only assertion journal, read-only | API demo graph built in memory from the demo decisions |

## Never allowed

- order placement, trading, withdrawal, transfer, convert, margin/futures, staking/earn mutation;
- automatic rebalancing or a hidden execution-ready path;
- browser forms or APIs for IBKR/Binance credentials;
- model/GraphRAG output treated as a transaction or numeric source of truth;
- provider, database, Redis, or model calls in demo mode;
- silent presentation of stale, partial, estimated, or contradictory data as complete.

## Degraded data

Surfaces state freshness and provenance. A delayed provider may use cached or partial values with clear copy; it must not block unrelated product areas. Currency/FX date, valuation timestamp, coverage gaps, and null/default rules are part of each contract.

## Changes to behavior

Update the relevant deterministic fixtures, contract tests, and one of the focused guides: [Integrations](integrations.md), [Advisor](advisor.md), or [Operations](operations.md). UI work follows [DESIGN.md](../DESIGN.md).
