# Product and safety boundaries

Finance-OS is an advisory, read-only personal cockpit. It organizes financial data and analysis for one owner; it is not a bank, broker, robo-advisor, or multi-tenant platform.

## Main surfaces

| Area | Current role |
|---|---|
| Cockpit | Net worth, expense structure, alerts, commitments, and high-level status |
| Expenses | Transaction exploration, categorization, enrichment, recurring costs, budgets |
| Assets | Asset/position views, valuation, external investment snapshots |
| Investments | Decision first: verdict, actions per account, explanations, decision history and owner responses, then observed performance and positions; decision settings (household, policy, instrument classes) on a sub-page |
| Goals | Personal financial goals and progress |
| Radar | Monitored markets, deterministic market signals, dated events, and freshness around the D3 Signal Field. Radar observes and never recommends |
| Social Intelligence | Source library: who Finance-OS listens to (identity, tags, light status). Source management is Admin-only |
| Integrations | Powens connection lifecycle plus read-only IBKR/Binance status and provider-owned sync |
| Advisor | Monthly investment plan, allocation guidance, risk framing, and investment profile |
| Chat | Focused financial conversation with evidence, assumptions, caveats, and hypothetical simulations |
| Mémoire | Immersive temporal memory map for concepts, evidence, and relationships |
| Coûts | Fixed infrastructure estimates plus measured Social/X and Advisor spend, with provenance and partial coverage |
| Santé | Human provider health, freshness, valuation coverage, and actionable recovery links |
| Orchestration | Manual job runs, operation progress, recent results, and Social/X maintenance tools |
| Trading Lab | Research scenarios and backtests only |

The route tree under `apps/web/src/routes/` is the routing source of truth; `apps/web/src/components/shell/nav-items.ts` defines visible navigation.

Primary navigation follows the canonical Command Pixel route map: Cockpit, Argent (Dépenses, Patrimoine, Investissements, Objectifs), IA (Advisor, Chat, Mémoire), Radar, and Ops (Orchestration, Coûts, Intégrations, Santé, Admin mode only). Mobile uses Cockpit, Dépenses, Patrimoine, Advisor, and Plus (secondary destinations and Admin Ops entries). Nav visibility is not a security boundary; pages keep their own demo/admin handling.

Radar lives at `/radar` and Social Intelligence at `/social-intelligence`, a separate canonical screen of the Radar product area reached from Radar, the command palette, and the mobile Plus drawer; both are normal product destinations available in demo and admin. The legacy `/signaux`, `/signaux/marches`, `/marches`, and `/actualites` routes redirect permanently to `/radar`; `/signaux/social` and `/signaux/x-twitter` redirect to `/social-intelligence`.

Investissements (`/investissements`) leads with the current decision episode read from `/dashboard/intelligence/investments`: verdict, capital, actions per account, general and withdrawn recommendations, open Flash items, rejected candidates, risk gate, data quality, and provenance. Doing nothing is shown as a full decision, not an empty page. The decision history lists the episodes with the journal integrity check; `?decision=<episodeId>` opens one past episode as recorded, and the other search params keep the positions filters. Observed performance and the positions table follow the decision, with the engine's self-evaluation (no demonstrated predictive skill). Both modes read the same API: the demo decision is computed by the engine on fictional data, never by web fixtures, and an admin read that comes back in demo mode is refused rather than shown. Recording an owner response (done, modified, not followed, seen) and running a manual cycle are Admin-only; demo hides both controls and says so.

Réglages de décision (`/investissements/reglages`, linked from the Investments header, no separate navigation entry) shows what the engine needs from the owner, each value with what it changes in the decision: the household profile from `/dashboard/intelligence/settings` (essential spending sets the safety buffer, and liquidity actions abstain until it is declared), the investment policy (core targets and bands, single-line cap, crypto budget, minimum gain, rationale, satellite fixed at 0; the default policy is shown as not approved), and the held instruments from `/dashboard/intelligence/instruments`, unclassified lines first and flagged since the engine proposes no allocation while material value is unclassified. Admin declares a new household version, approves a policy, or classifies an instrument; every write is a new append-only version validated against the shared contract, refreshes the settings, instruments, and decision reads, and applies from the next decision cycle, which the page offers to run. Demo shows the API demo settings read-only with one explanatory line and never calls a write; a failed admin read shows an unavailable state with a retry, never demo values.

Ops uses four distinct canonical routes: `/couts` for cost visibility, `/sante` for system health, `/integrations` for provider lifecycle and provider-owned synchronization, and `/orchestration` for registered jobs and maintenance actions. The legacy `/ia/couts` route redirects permanently to `/couts`. Demo keeps all four routes deterministic and read-only.

Compatibility routes remain deliberately small and permanent for existing bookmarks: `/transactions` redirects to `/depenses`, `/memoire` and `/ia/memoire/graph` redirect to `/ia/memoire`, and `/ia/strategie-investissement` redirects to `/investissements`. `/ia/trading-lab` is an Admin-only expert research route available through the command palette, not a primary navigation destination. `/health`, `/healthz`, `/version`, and `/powens/callback` are service or integration routes rather than product navigation.

## Sources of truth

| Domain | Admin source | Demo source |
|---|---|---|
| Bank accounts/transactions | Powens-normalized PostgreSQL rows | deterministic dashboard fixtures |
| External investments | IBKR Flex and Binance read-only snapshot tables | deterministic external-investment fixtures |
| Markets/news/signals | provider cache/state and normalized tables | deterministic market/news fixtures |
| Goals/budgets/commitments | PostgreSQL domain tables | deterministic domain fixtures |
| Financial calculations | `packages/finance-engine` over normalized input | same engine or versioned expected fixtures |
| Investment decisions | append-only decision episodes and owner responses | API demo computed by the same engine on fictional data |
| Advisor narrative | audited provider run over deterministic bundle | deterministic Advisor fixtures |
| Knowledge graph | internal derived service | deterministic graph fixtures |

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
