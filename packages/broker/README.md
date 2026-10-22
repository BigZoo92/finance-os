# @finance-os/broker

The execution boundary of AlphaFabric (design record AF-08 in
`docs/finance-os-intelligence/alphafabric/01_DESIGN.md`, product rules in
`docs/finance-os-intelligence/07_PRODUCT_AND_AUTOMATION.md` §9–13).

A decision is not an order. An `ExecutionIntent` is created from a stored
DecisionEpisode's selected action. It is frozen and identified by its
canonical hash. It goes through pre-trade checks, an approval bound to that
hash, an armed kill switch and, in paper, a signed authorization. Only then
can an adapter see it.

This package is separate from `packages/external-investments`, which stays
strictly read-only (IBKR Flex, Binance GET allowlist). The two share no code
and no environment variables.

## What is enabled, built, and absent

| Capability | Status |
|---|---|
| Simulation (`createSimulationAdapter`, uses `simulateFill`) | **Enabled.** Nothing leaves the process. |
| IBKR paper adapter (`createIbkrPaperAdapter`) | **Built but disabled.** Submitting requires paper config, a paper guard, a valid owner-signed authorization, an approval bound to the hash, and an armed kill switch. |
| Live trading | **Does not exist.** There is no `'live'` value in `BrokerEnvironment`, no live adapter and no live config. `live-gate.ts` always returns `blocked`. |

No feature flag or environment variable on its own can move paper to live.
Paper is never enabled by configuration alone either: without a stored,
unexpired, correctly signed authorization, every paper intent ends in
`RISK_REJECTED` (`authorization_missing`, `authorization_expired`, …).

## Modules

| File | Role |
|---|---|
| `types.ts` | `BrokerEnvironment = 'simulation' \| 'paper'`, `ExecutionIntent`, `BrokerOrderState`, and `INTENT_STATE_FOR_BROKER_STATE` (onto finance-engine's `IntentState`). Also the `BrokerAdapter` interface and the typed `BrokerError` codes: `timeout`, `rate_limited`, `server_error`, `network`, `rejected`, `unknown_state`, `auth`. |
| `intent.ts` | `createExecutionIntent` (validation and freezing), the canonical JSON and hash, and the client order id (`fos-` + 24 hex characters of the hash). |
| `config.ts` | `resolveBrokerConfig(env)`. Fails closed to `simulation` and lists the problems it found. |
| `paper-guard.ts` | `createPaperGuard`: requires a `DU…` account and an https gateway host on the allowlist; public IBKR hosts are refused. Its `verifyGatewayAccounts` refuses any gateway that reports a non-paper account. |
| `authorization.ts` | Ed25519 verification of the signed paper authorization (WebCrypto `Ed25519`): caps, allowlist, validity, and nonce binding, revocation and single use. |
| `ibkr-paper-adapter.ts` | Client Portal Gateway adapter: timeouts, bounded jittered retries **for reads only**, 429 backoff, an allowlist for order-reply questions, and no re-submission. |
| `executor.ts` | Orchestration: idempotent, restart-safe (journal-driven), trips the kill switch on incidents. |
| `journal.ts` | `ExecutionJournal` port plus the in-memory reference implementation. |
| `reconciliation.ts` | Pure report: `matched`, `partial_fill`, `missing_at_broker`, `unknown_at_broker` (orphan), `quantity_mismatch`. It never sends an order. |
| `live-gate.ts` | Future live-canary checklist; always `blocked` (`LIVE_ADAPTER_EXISTS = false`). |
| `simulation-adapter.ts` | The enabled path. |
| `fake-gateway.ts`, `test-support.ts` | Test support only: a deterministic in-process gateway with faults, plus fixtures. |

## Execution flow

1. `propose(intent)` runs finance-engine's `preTradeChecks`: kill switch, venue, quantity, per-order and daily caps, price freshness, and a collar of `min(limits, intent)`. The intent moves to `AWAITING_APPROVAL` or `RISK_REJECTED`. A duplicate intent (same hash) returns the stored one.
2. `approve({ intentId, challengeHash })` succeeds only if the challenge equals the hash recomputed from the stored intent. The approval TTL is `approvalTtlMinutes`, 15 by default.
3. `execute(intentId)` checks, in order:
   - the approval exists and has not expired (otherwise `EXPIRED`);
   - the hash recomputed now equals the approved hash (otherwise `RISK_REJECTED: modified_after_approval`);
   - the pre-trade checks pass again;
   - the paper authorization is valid;
   - the gateway preflight passes: session authenticated and every account is `DU…`.

   It then re-reads the kill switch, consumes the authorization once for this order hash, and moves to `SUBMITTING`. The adapter then repeats the session and account check and the kill-switch check (`beforeSend`) before sending, once.
4. Outcomes:
   - `accepted` moves the intent to `SUBMITTED`, and fills follow.
   - `rejected` or `not_sent` moves it to `REJECTED`.
   - `unknown` (timeout, partition, 5xx or 429 on the order request, or an unrecognised body) moves it to `UNKNOWN`. It is never re-sent. `reconcile()` finds the order by client order id, or closes it as `REJECTED` once it is absent from a complete broker snapshot after the grace period (15 min).
5. `recover()` at start-up turns an interrupted `SUBMITTING` into `UNKNOWN`.
6. Incidents trip the kill switch: a live account detected, a forged authorization or nonce conflict, an overfill, an orphan or mismatch found by reconciliation, an `UNKNOWN` unresolved past its grace period, or repeated rejections (`circuitBreaker`).

An `UNKNOWN` order that reconciliation finds working at the broker moves back to `SUBMITTED` (the `IntentState` edge `UNKNOWN → SUBMITTED`); it is located, never re-sent. One the broker itself reports in an unknown state keeps the `UNKNOWN` label, its broker order id marking it as located.

## Signed paper authorization

The owner signs the canonical JSON with an Ed25519 key that never touches the
server. The signed bytes are
`finance-os/paper-trading-authorization/v1\n` + `canonicalJson(authorization)`.

```json
{
  "authorization": {
    "version": 1,
    "scope": "paper",
    "accountId": "DU0000001",
    "maxOrderEur": 250,
    "maxDailyEur": 500,
    "instruments": [{ "conid": "756733", "isin": "IE00B4L5Y983" }],
    "validFrom": "2026-11-01T00:00:00.000Z",
    "validTo": "2026-11-30T00:00:00.000Z",
    "nonce": "<≥ 22 random base64url characters>",
    "issuedAt": "2026-10-31T18:00:00.000Z"
  },
  "signature": "<base64url Ed25519 signature>"
}
```

The authorization is refused if any of these holds:
- it is missing, or has unknown or missing keys;
- the signature is bad (this also trips the kill switch);
- the scope is not `paper`, or the account is not the configured `DU…` account;
- it is not yet valid, has expired, or its validity exceeds 92 days;
- the order's conid is not on the allowlist (and when both sides carry an ISIN, the ISINs must match);
- the order is over `maxOrderEur`, or the committed UTC-day total would exceed `maxDailyEur`;
- the nonce is revoked, or was seen before on a different document (this also trips the kill switch);
- the nonce was already used for the same order.

`signPaperAuthorization` exists for owner tooling and tests. Tests generate
throwaway keys.

## Configuration (server only)

| Variable | Meaning |
|---|---|
| `BROKER_ENVIRONMENT` | `simulation` (default) or `paper`. Any other value falls back to `simulation` and reports a problem. |
| `IBKR_PAPER_GATEWAY_URL` | Self-hosted Client Portal Gateway base URL, `https://…/v1/api`. |
| `IBKR_PAPER_GATEWAY_ALLOWED_HOSTS` | Comma-separated list of paper gateway hosts. The URL host must be on it; wildcards are ignored. |
| `IBKR_PAPER_ACCOUNT_ID` | Paper account id. It must match `^DU\d+$`. |
| `IBKR_PAPER_TIMEOUT_MS` | Optional; 1000–60000, default 10000. |
| `PAPER_TRADING_AUTHORIZATION_PUBLIC_KEY` | Ed25519 **public** key (PEM SPKI, or base64/base64url raw or SPKI). A private key is refused. |

`IBKR_FLEX_*` variables are never read here.

The gateway serves a self-signed certificate. Give the adapter a `fetch` that
trusts that certificate (Bun: `tls.ca`); never disable verification.

## Wiring status

Done (still disabled):

1. Tables: migration 0049 (`exec_intent.environment` allows `simulation` and `paper`, never live; `exec_paper_authorization`, `exec_paper_authorization_event` for revocation, `exec_paper_authorization_use` for single use; `client_order_id`, `broker_order_id`) and migration 0051 (`exec_paper_fill` keyed by execution id, `exec_intent_event.occurred_at` for the executor's clock, and the order guard now lets `broker_order_id` be recorded once).
2. `ExecutionJournal` and `AuthorizationNonceStore` over those tables: `@finance-os/db/execution` (row level, compare-and-set) adapted in `apps/api/src/routes/dashboard/domain/execution/postgres-journal.ts`. The executor runs on them end to end against PostgreSQL with the fake gateway (`paper-execution.integration.test.ts`).
3. Admin-only API routes (`/dashboard/execution/paper/*`, never reached in demo): the boundary status (environment, kill switch, authorization validity, `live: does_not_exist`), storage of an owner-signed authorization verified with `PAPER_TRADING_AUTHORIZATION_PUBLIC_KEY`, and revocation as an event. `createPaperExecutor` composes `resolveBrokerConfig`, `createPaperGuard`, `createIbkrPaperAdapter`, `importAuthorizationPublicKey` and `createExecutor`; without a complete configuration every paper operation answers `paper_not_configured`.

Deliberately absent: any route that proposes, approves or submits a paper order. Adding one needs the owner's written authorization; it must go through `createPaperExecutor` so the config, paper guard, valid authorization, approval bound to the hash and armed kill switch are all enforced in that code path.

Operator steps once a submission route exists:

1. Run a Client Portal Gateway, logged into a **paper** user, on an allowlisted host. Set the variables above.
2. The owner signs an authorization offline and stores it through `POST /dashboard/execution/paper/authorizations`.

## Rollback

Any one of these stops submission at once:
- **Trip the kill switch.** Checked at proposal, at execution, and immediately before the order leaves. `cancelOpenOrders()` then asks the broker to cancel open orders.
- **Revoke the authorization**: `POST /dashboard/execution/paper/authorizations/:nonce/revoke` records a revocation event (rows are append-only, never deleted).
- **Set `BROKER_ENVIRONMENT=simulation`**, or unset any `IBKR_PAPER_*` variable. The config then resolves to simulation.

## IBKR documentation consulted (2026-10-21)

Direct fetches of interactivebrokers.com documentation pages returned HTTP 403
from the build environment. The facts below come from search-engine extracts
of the official pages. Anything unconfirmed is marked and handled
conservatively in code.

- Session: `POST /iserver/auth/status` (`authenticated`, `competing`, `connected`, …). `/tickle` about once a minute; sessions time out after about 6 minutes idle and last up to 24 h. `/iserver/reauthenticate` is deprecated in favour of `/iserver/auth/ssodh/init`.
  - Sources: `/docs/web-api/v1/endpoints/session/authentication-status`, `/docs/web-api/authentication/faq`.
- Orders: `POST /iserver/account/{accountId}/orders` with `{orders:[{acctId, conid, cOID, orderType, price, side, tif, quantity, …}]}`. The answer is either `[{order_id, order_status}]` or a question, `[{id, message[], messageIds[]}]`. A question is answered with `POST /iserver/reply/{id}` and `{confirmed}`. `cOID` must be unique for 24 h.
  - Sources: `/docs/web-api/v1/endpoints/orders/place-order`, `/docs/web-api/trading/orders/suppressible-message-i-ds`.
  - The changelog entry of 2026-10-07 adds a websocket "Order Server Prompt" (status `PendingSubmit`). This adapter never acknowledges it.
- Monitoring: `GET /iserver/account/orders` returns `{orders, snapshot}`. `GET /iserver/account/order/status/{id}` returns 503 for previous sessions. Cancel is `DELETE /iserver/account/{acct}/order/{id}`, and `-1` cancels all, so the adapter refuses that id. Trades come from `GET /iserver/account/trades?days≤7`, where `order_ref` is the cOID. Positions: `/portfolio/{acct}/positions/{page}` (100 per page) after `/portfolio/accounts`. Cash: `/portfolio/{acct}/ledger`.
- Pacing: 10 req/s on the CP Gateway, 1 per 5 s on order and trade lists and on `/portfolio/accounts`, and 1/s on `/tickle`. Breaking it returns 429, and repeat offenders go to a penalty box for about 10 minutes.
  - Source: `/docs/web-api/trading/usage-and-availability/pacing-limitations`.
- Unconfirmed in official text:
  - The `DU` prefix for paper accounts appears only in samples. The guard fails closed on anything else.
  - The exact body of a 401 after a gateway restart.
  - The error text for a duplicate `cOID`.
