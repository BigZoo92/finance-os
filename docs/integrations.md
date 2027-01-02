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

## BigZoo-OS providers

Facts below were read from the official pages on 2026-12-07; re-read them before changing an adapter. Every provider is off or idle without its credential or switch, and no anonymous route calls one ([contract](bigzoo-os/contract.md) §2, §9). Provider health goes through the reliability runtime ([Reliability](bigzoo-os/reliability.md)).

### Enedis through Conso API (Maison)

- Adapter: `packages/home` (Effect, `provider-runtime/policy`), scheduled by the worker; research and rejected fallback in [PROVIDERS.md](../packages/home/PROVIDERS.md). The API reads stored data and records owner refresh requests; it never calls Conso API.
- Auth: the owner consents on the Enedis customer area through https://conso.boris.sh/ and receives a personal token, sent as `Authorization: Bearer <token>`. Token and PRM live only in the worker environment (`HOME_CONSO_API_TOKEN`, `HOME_CONSO_API_PRM`). A 401 means a bad token or a PRM not covered.
- Request: `GET https://conso.boris.sh/api/<type>?pointId=<PRM>&dateDebut=YYYY-MM-DD&dateFin=YYYY-MM-DD` (end date exclusive), types `consommation_quotidienne` and `courbe_de_charge_consommation` (https://conso.boris.sh/documentation/). Enedis replaced Metering Data V5 by Mesure synchrone V2 on 28 September 2026 and cut V5 on 26 November 2026; old types answer 404 (https://conso.boris.sh/migration-2026). A User-Agent is required for public apps; the adapter always sends `HOME_CONSO_API_USER_AGENT`.
- Quotas: shared by every Conso API user, at most 5 requests per second and 10 000 per hour (homepage). Abuse (loops, retries while data is not published, mass resync after restart) blocks the IP within 12 hours, possibly for months, with no manual unblock (https://conso.boris.sh/blocage-ip). The adapter calls once per day at an irregular minute between 06:00 and 10:00 Paris, one afternoon retry, never retries 429 or 403 in the same run.
- Data: day D is usually published around 08:00 on D+1. The load curve needs hourly collection enabled on the Enedis account (no official Enedis page on that setting was reachable on 2026-12-07; `mon-compte-particulier.enedis.fr` renders only with JavaScript). Costs are estimates from owner tariffs, never invoices.

### Riot API and Data Dragon (RIFT//OS)

- Collection: only the Go collector calls Riot (`X-Riot-Token`, key in `RIOT_API_KEY` on the collector) and Data Dragon (no key). The rift normalizer reads raw documents; the API never calls Riot.
- Key types (https://developer.riotgames.com/docs/portal): a development key deactivates every 24 hours and is not for public use; a personal key (product registration, no verification) allows 20 requests per second and 100 per 2 minutes per region and may not run a public product, open alpha or beta included; a production key (registration, verification, Developer Relations review, typically a working prototype) starts at 500 per 10 seconds and 30 000 per 10 minutes per region, one product per key.
- Policies (https://developer.riotgames.com/policies/general, last updated 29 May 2025): show the "isn't endorsed by Riot Games" notice where players see it (`/rift/legal`); no MMR or ELO calculators or other alternatives to official ranking; no de-anonymizing players who cannot be identified from visible information; no unfair in-game advantage. The League policy (https://developer.riotgames.com/docs/lol) forbids analyzing players deliberately hidden by the game.
- Routing: regional hosts `americas`, `asia`, `europe`, `sea` (`{region}.api.riotgames.com`) and platform hosts such as `euw1`, `na1`, `kr` (`{platform}.api.riotgames.com`). The API list (https://developer.riotgames.com/apis) includes `account-v1`, `summoner-v4`, `league-v4`, `champion-mastery-v4`, `match-v5` and `lol-challenges-v1`. The exact endpoint paths used by the collector were written from memory and are not yet checked against a live call.
- Data Dragon: versions from https://ddragon.leagueoflegends.com/api/versions.json; Riot asks to use the most recent version for a given patch. The collector stores `champion`, `item` and `runesReforged` per version and locale.
- Public mode: the synthetic showcase until a production key is approved; data from a development or personal key stays owner-only.
- Published data rules: enabling publication requires the last Riot run (`ingest_cursor` `riot`/`run:last`) to report `keyType: production` and records that run's `startedAt` once as `rift_owner_settings.production_key_since` (never moved; disabling keeps it). Visitors see only records whose source document (`ingest_raw_document.fetched_at`, rank and mastery `fetched_at`) is at or after it; every published statistic is computed from that subset, and records without a source document stay owner-only. Without that value (column not migrated, never enabled) visitors get the showcase. Published projections also never pin a match in time: match ids are opaque, absolute timestamps (match start, mastery last play) are reduced to the UTC day and match durations to whole minutes; in-game relative timestamps stay. The owner view keeps exact values.

### Chess.com PubAPI (CHESS LAB)

- Collection: only the Go collector calls `https://api.chess.com/pub` (no key). Monthly archives: `/pub/player/{username}/games/{YYYY}/{MM}`, list at `/pub/player/{username}/games/archives`.
- Etiquette (https://www.chess.com/news/view/published-data-api): serial access is unlimited, parallel requests may get 429; send a recognizable User-Agent with contact information (`CHESSCOM_CONTACT`); revalidate with `If-None-Match` and `If-Modified-Since` (304). Data refreshes at most every 12 to 24 hours (the page states both); never present it as real time.
- Attribution (https://support.chess.com/en/articles/9650547-what-is-the-pubapi-and-how-do-i-use-it): state that the product is not affiliated with Chess.com.
- Fair play (https://www.chess.com/legal/fair-play, last updated 25 March 2026): no engine, tablebase or analysis tool during live or daily games, and no automated analysis of games in progress. The policy does not address analysis of completed games explicitly; CHESS LAB analyzes completed games only and accepts no arbitrary position from a visitor.

## Adapter checklist

1. Declare capabilities and a closed error vocabulary.
2. Implement deterministic demo fixtures without constructing the live client.
3. Gate refresh with admin/internal auth and propagate `x-request-id`.
4. Redact credentials, signatures, raw bodies, and unsafe error detail.
5. Normalize and deduplicate idempotently.
6. Record freshness, success/failure, coverage, and provenance.
7. Test forbidden methods, timeout/retry, partial failure, duplicate delivery, and demo isolation.
