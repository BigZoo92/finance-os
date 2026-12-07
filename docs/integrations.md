# Provider integrations

All external ingestion is read-only analytics. Provider calls are admin/runtime behavior and never occur in demo.

## Shared provider contract

`packages/provider-contract` defines capabilities, health, redaction, and error vocabulary; `packages/provider-runtime` applies runtime policy. UI read routes consume normalized local data or cache, not live provider calls. Provider refresh is explicit through an admin/internal route or worker job.

Every adapter preserves provider, source identifier, observed timestamp, normalized timestamp, provenance, request ID, and safe failure state. Raw payloads stay server-side and are never logged or placed in prompts.

## Powens

Powens supplies banking connections, accounts, transactions, and the investment lines of PEA, PEA-PME, CTO, life insurance and PER accounts.

Each sync reads `GET /users/me/accounts/{id}/investments` for those accounts (wrapper from `resolvePowensWrapper`). The read is fail-soft: a failed or empty read degrades that account only. In the ledger, an investment account with lines holds one line per holding (ISIN instrument when `code` is a valid ISIN, `etf` when the research universe lists it, otherwise `fund`; an uncoded euro fund becomes `euro_fund`, any other uncoded line `other`) plus a CASH line for the balance the lines leave unexplained above one unit; each `unitvalue` is also recorded as a `STATEMENT` price available from the read time. Without usable lines, a non-zero balance is one opaque `other` line, never cash, and the skip reason (`powensInvestmentsUnavailable`, `powensInvestmentsEmpty`, `powensInvestmentsNotFetched`) is counted on the ingest run. The lines are also mirrored to `investment_position` rows bridged to the account `asset` (closed after a failed read), so `/investissements` and `/patrimoine` list them by name, ISIN and value while valuation keeps counting the account once.

The connect URL includes a signed callback state from `apps/api/src/auth/powens-state.ts`. It is HMAC-signed with `AUTH_SESSION_SECRET`, contains `admin: true` and an expiry, lasts ten minutes with bounded clock skew, and is verified timing-safely. The callback accepts an admin session or valid state, respects `EXTERNAL_INTEGRATIONS_SAFE_MODE`, audits the decision, encrypts sensitive values, and never returns codes/tokens to the browser.

Typed jobs use `POWENS_JOB_QUEUE_KEY` (`powens:jobs`) and the serializers in `packages/powens/src/jobs.ts`. Connection status vocabulary comes from current schemas/repositories, not historical docs.

## IBKR Flex and Binance

IBKR remains on Flex reporting. Binance remains on signed read-only Spot/Wallet GET allowlists.

Server-only credentials:

- `IBKR_FLEX_TOKEN`
- `IBKR_FLEX_QUERY_IDS`
- `BINANCE_SPOT_API_KEY`
- `BINANCE_SPOT_API_SECRET`

Never add browser credential forms or reintroduce the legacy `external_investment_credential` table (dropped in migration 0038). Forbidden capabilities include orders, withdrawal, transfer, convert, margin/futures, staking/earn mutation, rebalancing, and any hidden execution-ready path.

An IBKR Flex query is requested with `SendRequest`, then `GetStatement` is polled until the statement is generated. IBKR answers 1019 ("statement generation in progress") meanwhile, so the poll waits up to `IBKR_FLEX_STATEMENT_WAIT_MS` with a gentle backoff that stays under the Flex pacing limit (error 1018). If the statement is still not ready, the sync run records `PROVIDER_STATEMENT_NOT_READY` with a safe message, and `/integrations` shows "Relevé IBKR pas encore prêt" with a retry action. It is not reported as a normalization failure.

A Flex response can hold several `<FlexStatement>`s: one per account and, with a daily breakdown (for example a `Last365CalendarDays` period), one per business day. Positions, the cash report and the equity summary come from each account's latest statement (by `toDate`, then `whenGenerated`); trades and cash transactions are gathered from every statement and deduplicated by their IBKR ids. A cash-only account therefore still yields its cash positions, which reach valuation, Patrimoine and Investissements. When a sync succeeds without any holding (an empty Binance account, an IBKR period without activity), `/integrations` and `/investissements` say "Connexion opérationnelle · aucun avoir détecté" instead of showing nothing.

Jobs use the package key `external-investments:jobs`. Normalized snapshots and provider health feed valuation, the investments UI, diagnostics, and the Advisor. Missing FX/price/provider data must remain visible as partial or stale rather than fabricated.

## News, markets, macro, and social signals

Worker/admin ingestion writes normalized cache/state tables. Dashboard routes read that local state and expose provenance, clustering/deduplication, freshness, and provider health. Supported source code lives under:

- `apps/api/src/routes/dashboard/routes/` and repositories/services for news, markets, signals;
- `apps/worker/src/` schedulers/ingestion;
- `packages/provider-contract` and `packages/provider-runtime`.

Social and news content is untrusted input. Sanitize metadata, bound fetches, enforce destination allowlists, and keep it out of execution decisions. A provider outage degrades its surface only.

The web surfaces are `/radar` (markets overview, deterministic market signals, persisted signal items shown as dated events, freshness; Admin-only manual market refresh) and `/social-intelligence` (followed sources; Admin-only create, enable/disable, delete, and X lookup). Manual Social import, Free Firehose estimate/run, X daily sync, and X source resolution live in the Social job detail on `/orchestration`; they reuse the existing guarded admin contracts and require explicit confirmation for live work. Ingestion runs, provider diagnostics, and raw statuses are not shown on Radar or Social Intelligence.

Provider lifecycle ownership stays on `/integrations`: Powens connect/reconnect, "Ajouter une banque" (the same signed connect flow, offered to Admin next to sync/reconnect once one bank exists, hidden in safe mode and demo), cooldown-aware sync, and disconnect confirmation; IBKR and Binance server-managed read-only sync. The UI never exposes credentials, provider references, raw payloads, request IDs, or raw provider errors. `/sante` consumes only normalized human health, freshness, and coverage states, while `/orchestration` links back to Integrations instead of duplicating provider sync actions.

When news fetching, ingestion, cache, fallback, fixtures, schema, or UI wiring changes, update this document in the same change.

## Adapter checklist

1. Declare capabilities and a closed error vocabulary.
2. Implement deterministic demo fixtures without constructing the live client.
3. Gate refresh with admin/internal auth and propagate `x-request-id`.
4. Redact credentials, signatures, raw bodies, and unsafe error detail.
5. Normalize and deduplicate idempotently.
6. Record freshness, success/failure, coverage, and provenance.
7. Test forbidden methods, timeout/retry, partial failure, duplicate delivery, and demo isolation.
