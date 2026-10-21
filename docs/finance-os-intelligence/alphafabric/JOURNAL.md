# AlphaFabric — durable journal

> Living status of the AlphaFabric mandate (owner brief of 2026-10-21), kept in the repository so the work survives context compaction and session changes. Git history holds the details; this file holds the state, the open lots, the blocked actions and the facts a new session must know. Update it at the end of every lot.

## Mandate and hard limits

- Transform `intelligence/v1` into AlphaFabric: World Model → Forecast Engine → Decision Engine → Execution Intent, Wealth Core preserved, Alpha Laboratory gated by prospective evidence.
- Never: transmit a real order, connect a live broker able to trade, move money, enable live automation, bypass authorization, exfiltrate or commit a secret, destroy data without a verified restore, hide a failing test, present a backtest as prospective evidence, alter an experiment after the fact.
- Paper order capability is built but stays disconnected until the written authorization the project contract requires; live needs a new, distinct, written authorization.

## Environment facts (2026-10-21)

- Branch `alphafabric/v1` from `intelligence/v1` (`18e653c`, 59 commits over `main` `b89dfdd`). Nothing pushed.
- Shell: `node` lives in `~/.nvm/versions/node/v24.21.0/bin` (prefix `PATH` explicitly); `bun` 1.3.13 at `/opt/homebrew/bin`; `pnpm` not on PATH; git needs `GIT_CONFIG_GLOBAL=/dev/null` in the sandbox and an explicit `-c user.name -c user.email` to commit.
- Docker is reachable only outside the sandbox. Disposable test containers: `finance-os-test-pg` (PostgreSQL 16, `127.0.0.1:55432`) and `finance-os-test-neo4j` (`127.0.0.1:57474`/bolt). Never touch other containers.
- Rust toolchain: `~/.cargo/bin/cargo` 1.96.1 (outside the sandbox).
- Python 3.14 venv in `apps/quant-service/.venv` (numpy, pandas only).
- Outbound HTTP works through the sandbox proxy with `NODE_USE_ENV_PROXY=1` for Node fetch. Reachable on 2026-10-21: ECB Data API, Yahoo chart, Binance public data (`data-api.binance.vision`), Kraken public, FRED graph CSV, SEC EDGAR, AMF, ESMA, CoinGecko. Stooq 403, GDELT 429, ALFRED timeout.
- No production access (Dokploy, VPS, production env, CDN), no provider credentials, no LLM API key, no Discord webhook in this environment.

## Lots

| Lot | Scope | Status |
|---|---|---|
| 0 | Claim matrix (`00_CLAIM_MATRIX.md`), design (`01_DESIGN.md`), PIT market contracts and panel with first leakage canaries, forecast and regime contracts | done |

## Blocked external actions

| Action | Reason | What exists instead |
|---|---|---|
| Production deployment, smoke tests on the deployed service | No access | Local validation |
| Production backups, PITR, offsite copy | No access | `scripts/db-backup.ts` |
| Real provider history (IBKR, Binance, Trade Republic, banks) | Credentials only in production | Import tools tested with fakes |
| Live LLM calls (extraction, LLM challenger, faithfulness) | No API key | Deterministic tiers; LLM tiers tested with fakes |
| Discord delivery | No webhook | Relay tested with fakes |

## Validations that need calendar time

Filled as engines start issuing prospective forecasts.
