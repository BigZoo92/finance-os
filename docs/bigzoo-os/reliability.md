# Integration reliability (operator guide)

Platform runtime in `packages/integrations` (`@finance-os/integrations`). It records provider runs, keeps one state per provider, opens and closes incidents, sends short Discord notices and can prepare repair tasks. It never calls a provider itself and never merges, pushes or deploys.

## Provider states

| State | Meaning | Typical cause |
|---|---|---|
| `healthy` | Recent runs succeed and data is within its freshness budget. | |
| `delayed` | No failure, but no success within the budget, or the provider reported late data. | Enedis publishes nothing for two days |
| `degraded` | Repeated transient failures, a first code defect, or a provider recovering. | 2 network errors in a row, rate limits |
| `unavailable` | Transient failures reached the outage threshold. | 4 consecutive 5xx |
| `auth_required` | The owner must act. | expired token, revoked consent, invalid config |
| `disabled` | Not configured or switched off. | `skipped` run with `not_configured` |
| `broken` | The same code defect repeated. | 2 schema changes in a row |

Hysteresis: one failed request never changes a healthy provider; leaving `unavailable`, `broken` or `auth_required` takes 2 successes in a row. Freshness budgets are per provider (`packages/integrations/src/providers.ts`): Powens 36 h, Enedis 54 h (daily data is published the next morning), market data 30 h, IBKR, Binance, Chess.com and Riot 48 h, Discord and LLM on demand.

## Reporting runs (domains)

```ts
const { reporter } = createWorkerReliability({ ... })      // apps/worker/src/reliability
await reporter.recordRun({ provider: 'enedis', operation: 'daily-consumption',
  outcome: 'failure', errorClass: 'schema_change', durationMs, requestId, evidence })
```

`recordRun` never rejects. With `runProviderOperation`, use `toProviderRunReport(outcome)` from `@finance-os/provider-runtime/run-report` for `outcome`, `errorClass` and `durationMs`. Finance keeps its own status columns; `apps/worker/src/reliability/finance-adapters.ts` maps Powens and IBKR/Binance outcomes without changing them and never marks a Finance failure as a code defect.

## Incidents

Taxonomy: transient (`provider_downtime`, `rate_limit`, `network`, `delayed_data`), owner action (`auth_expired`, `revoked_consent`, `invalid_config`), code defect (`schema_change`, `parsing_bug`, `mapping_bug`, `application_regression`). An incident opens only when the provider leaves `healthy`. One active incident per fingerprint (provider, category, operation). P2 (degraded, delayed) is recorded, not announced. P1 (unavailable, broken, owner action) and every escalation are announced; a recovery is announced when the opening or escalation was. A fingerprint that recovered less than 6 h ago reopens silently. An incident is repairable only for a code defect with deterministic reproduction evidence (fixture path).

## Discord

Events: incident opened, escalated, recovered, owner action required, repair attempt, task created, PR prepared, CI failure, merge, deploy validation failure, rollback. Text holds ids, enums and a short fingerprint only, then a redaction pass removes URLs (webhook included), e-mails, long numbers (PRM, accounts), amounts, kWh, IBANs and tokens. At most 4 notices per provider and hour, then `suppressed`. One notice per idempotency key.

- Dry run (default, `RELIABILITY_DISCORD_MODE` unset): notices are written to `incident_notification` with `delivery = dry_run` and shown on the Santé page. Nothing is sent.
- Live (`RELIABILITY_DISCORD_MODE=live`): notices are added to the existing `notification_outbox` on channel `discord_system`. The existing relay sends them with `DISCORD_WEBHOOK_SYSTEM_URL` when `NOTIFICATION_RELAY_ENABLED=true`, with its rate limits, bounded retries and privacy guard. There is no second webhook. The Go ops-alerts daemon (`ALERTS_WEBHOOK_URL`) is unchanged.

## Repairs

- Mode A (default, zero cost, no API key): evidence bundle, then a task in Markdown and JSON plus issue and PR bodies, stored on the attempt (`GET /ops/reliability/repairs/:id/task`). The owner pastes it into Codex. Nothing runs.
- Mode B (subscription runner): adapter shell only, off unless `REPAIR_MODE_B_ENABLED=true`, refused in CI and in containers, needs an injected local runner. It builds `codex exec --sandbox workspace-write --json --output-last-message <file> -` with an allowlisted environment. Never copy ChatGPT credentials (`auth.json`) to CI or production.
- Mode C (paid API): off unless `REPAIR_MODE_C_ENABLED=true`, a key and explicit per-run, daily and monthly budgets plus a daily invocation cap. Spend is recorded in `repair_budget_usage`; reaching a budget sets the `mode:C` kill switch. No fallback to another mode.

Policy gate (`repair/policy-gate.ts`, also `bun infra/repair/gate.ts --repo <dir> --base <ref> --head <ref> <provider>`, which reads paths, modes, renames and deletions from `git diff --raw -z`; the `<diff> <provider>` form parses text only): low risk only when every pre- and post-image path is inside the provider adapter paths, the diff parses strictly (hunk line counts; headers only outside hunks), no rename, copy, mode, binary or deletion change appears, no removed line weakens a guard, a test and a contract fixture are changed, the diff is small, and no high-risk path or content appears (auth, secrets, env, migrations, financial calculations, infra, CI, deployment, dependencies, cross-domain, the repair system, security config, new network destinations, process execution, check bypasses). IBKR and Binance (read-only finance boundary), Discord and LLM are not repair eligible. The verdict never depends on the model that wrote the patch. CI is an independent check. With `REPAIR_AUTO_MERGE=true`, a low-risk attempt with every required check green becomes `merge_eligible`; the orchestrator never merges.

Safety: one active attempt per fingerprint, at most 3 attempts per 7 days, 24 h cooldown, no new attempt while one waits for the owner, executor timeout, audit row per step, repair failures never open incidents.

## How to stop

- Everything at once: Santé page "Tout arrêter", or `REPAIR_KILL_SWITCH=true` (read again at every step).
- One provider: `REPAIR_DISABLED_PROVIDERS=enedis,riot`, or `POST /ops/reliability/kill-switch {"scope":"enedis","stopped":true}`.
- Paid mode only: scope `mode:C`.
- Discord: unset `RELIABILITY_DISCORD_MODE` (back to dry run) or `NOTIFICATION_RELAY_ENABLED=false`.
- Reporting itself: `RELIABILITY_ENABLED=false` (default).

## How to dry-run locally

`bun infra/repair/dry-run.ts` runs the synthetic provider (schema change with a prompt-injection payload) without database, network or Discord, and writes `infra/repair/outbox/discord.jsonl` and the mode A task (gitignored). The full scenario is `bun test packages/integrations/src/e2e.test.ts`.

## Environment (names only)

| Name | Service | Secret | Default |
|---|---|---|---|
| `RELIABILITY_ENABLED` | worker, api | no | `false` |
| `RELIABILITY_INTERVAL_MS` | worker | no | `300000` |
| `RELIABILITY_DISCORD_MODE` | worker | no | `dry_run` |
| `RELIABILITY_NOTICE_CAP_PER_HOUR` | worker | no | `4` |
| `REPAIR_ENABLED`, `REPAIR_MODE`, `REPAIR_AUTO_MERGE` | worker | no | `false`, `A`, `false` |
| `REPAIR_MAX_ATTEMPTS`, `REPAIR_COOLDOWN_MINUTES`, `REPAIR_TIMEOUT_MS` | worker | no | `3`, `1440`, `600000` |
| `REPAIR_KILL_SWITCH`, `REPAIR_DISABLED_PROVIDERS` | worker, api | no | `false`, empty |
| `REPAIR_MODE_B_ENABLED` | local runner only | no | `false` |
| `REPAIR_MODE_C_ENABLED` | worker | no | `false` |
| `REPAIR_MODE_C_API_KEY` | worker | yes | empty |
| `REPAIR_MODE_C_BUDGET_RUN_USD`, `_DAILY_USD`, `_MONTHLY_USD`, `REPAIR_MODE_C_MAX_INVOCATIONS_PER_DAY` | worker | no | `0` (mode C unavailable) |

## Codex research (official docs, accessed 2026-12-07)

`developers.openai.com/codex/*` now redirects to `learn.chatgpt.com/docs/*`.

- `codex exec`: non-interactive mode for scripts and CI, read-only sandbox by default, `--sandbox workspace-write`, `--json`, `--output-last-message`, prompt from stdin with `-`. https://learn.chatgpt.com/docs/non-interactive-mode
- Authentication: "Sign in with ChatGPT" uses plan credits, an API key uses API pricing. For CI the docs recommend an API key; ChatGPT-plan auth in automation is an "advanced" path for trusted private runners only, never public or open-source repositories, one `auth.json` per runner. https://learn.chatgpt.com/docs/auth and https://learn.chatgpt.com/docs/auth/ci-cd-auth
- Codex cloud requires ChatGPT sign-in; tasks start from the web, `@codex` on GitHub or `codex cloud exec` (experimental). No public REST API is documented. https://learn.chatgpt.com/docs/cloud
- Codex SDK (`@openai/codex-sdk`) wraps the CLI and uses its authentication. https://learn.chatgpt.com/docs/codex-sdk
- `openai/codex-action` requires an API key secret (`openai-api-key`); ChatGPT-plan auth is not documented for it. https://github.com/openai/codex-action
- API usage is billed per token, plus tool charges. https://developers.openai.com/api/docs/pricing and https://learn.chatgpt.com/docs/pricing

Conclusion: only mode A has no marginal cost and needs no credential. Plan-included Codex usage (local `codex exec` signed in with ChatGPT, Codex cloud) has no per-run charge within plan limits, but it is not a documented automation path for a public repository or a production container, so mode B stays a local, opt-in shell. Anything with an API key, including `codex-action`, is billed.
