# Local development

This guide runs Finance-OS on one machine with real accounts. The infrastructure runs in Docker. The API, worker, and web app run on the host. For variable ownership, see [Configuration](configuration.md). For provider boundaries, see [Integrations](integrations.md).

## Prerequisites

| Tool | Version | Install |
|---|---|---|
| Bun | 1.4.2 (`.bun-version`) | `curl -fsSL https://bun.sh/install \| bash -s "bun-v1.4.2"` |
| Node.js | 24.21.0 (`.nvmrc`) | `nvm install && nvm use` |
| pnpm | 11.28.0 (`packageManager`) | `corepack enable`, then `pnpm --version` |
| Docker | Compose v2 | Docker Desktop or an equivalent engine |

```sh
pnpm install --frozen-lockfile
```

## The root `.env`

Create `.env` from `.env.example` only if it does not exist yet. Never commit it. Every root command reads it, and a variable already set in the shell wins over the file.

In local development, the API, worker, and web app run on the host, not in Compose. Their URLs must therefore use host addresses and published ports. Docker service names such as `postgres`, `redis`, or `api` do not work here:

| Variable | Local value |
|---|---|
| `DATABASE_URL` | `postgres://<POSTGRES_USER>:<POSTGRES_PASSWORD>@localhost:54322/<POSTGRES_DB>` (`POSTGRES_PORT`, default `54322`) |
| `REDIS_URL` | `redis://localhost:<REDIS_PORT>`, the same port Compose publishes (`REDIS_PORT`, default `6379`) |
| `API_INTERNAL_URL` | `http://127.0.0.1:3001` |
| `GRAPH_PROJECTION_HTTP_URL` | leave unset (`http://127.0.0.1:7474`), or match `NEO4J_HTTP_PORT` |
| `NODE_ENV` | unset or `development`, never `production` |

`NODE_ENV=production` turns on the production requirements: secure cookies that a plain `http://localhost` session never receives, the production Powens redirect, and the mandatory internal tokens. Login then fails, and so does the Powens callback.

If another project already uses a port, change the published port and the matching URL together. For example, with `REDIS_PORT=6380`, set `REDIS_URL=redis://localhost:6380`.

Validate the file without printing any value:

```sh
pnpm env:check
```

## Start the stack

```sh
pnpm infra:up               # PostgreSQL, Redis, Neo4j, Qdrant, knowledge and quant services
pnpm db:migrate             # applies the migration journal with the root .env
pnpm db:seed:intelligence   # venues and rules for the decision system (idempotent)
pnpm dev:apps               # API on :3001, worker, web on :3000
```

Open `http://localhost:3000`, always on `localhost` rather than `127.0.0.1`. Powens redirects back to `localhost`, and the admin session cookie is scoped to the host it was set on.

Compose publishes PostgreSQL on `POSTGRES_PORT` (default `54322`) and Redis on `REDIS_PORT` (default `6379`). It publishes the Neo4j HTTP API on `127.0.0.1:${NEO4J_HTTP_PORT:-7474}` only, which lets the host API and worker reach the graph projection. `pnpm infra:ps`, `pnpm infra:logs`, and `pnpm infra:down` manage the containers. `infra:down` keeps the volumes.

### Port conflicts

- **3000 (web).** It must be free. Powens redirects to `http://localhost:3000/powens/callback`, and Vite silently moves to another port when 3000 is taken. Check with `lsof -nP -iTCP:3000 -sTCP:LISTEN` and stop the other process first.
- **3001 (API).** `API_INTERNAL_URL` must point to it.
- **54322, 6379, and 7474 (Compose).** Change `POSTGRES_PORT`, `REDIS_PORT`, or `NEO4J_HTTP_PORT` in `.env`, then update the matching URL.

## Admin password

The admin signs in with `AUTH_ADMIN_EMAIL` and a password whose hash lives in `.env`. To set or reset it, run the command below and type the password at the prompt. Do not pass it as an argument, which would leave it in the shell history.

```sh
pnpm auth:hash-b64
```

Copy the `AUTH_ADMIN_PASSWORD_HASH_B64=…` line into `.env`, then restart `pnpm dev:apps`. `AUTH_ADMIN_PASSWORD_HASH_B64` takes priority over `AUTH_ADMIN_PASSWORD_HASH`, `AUTH_PASSWORD_HASH_B64`, and `AUTH_PASSWORD_HASH`. A stale value in one of them is ignored as long as the B64 value is set.

## Connect providers

All provider credentials are server environment variables. The web app never asks for them.

### Powens (banks)

1. Set the Powens client variables (`POWENS_CLIENT_ID`, `POWENS_CLIENT_SECRET`, `POWENS_BASE_URL`, `POWENS_DOMAIN`). Set `POWENS_REDIRECT_URI_DEV=http://localhost:3000/powens/callback`, and register this exact URL for the Powens application.
2. Sign in as admin, open **Intégrations**, then select **Connecter** on the Powens card.
3. Each further bank uses **Ajouter une banque**. It opens the same signed connect flow and keeps the existing banks connected. **Synchroniser** refreshes the connected banks, and **Reconnecter** appears when a bank requires it.

### IBKR (Flex Web Service, read-only)

1. In the IBKR Client Portal, create an **Activity Flex Query** in XML format with these sections: Account Information, Open Positions, Trades, Cash Report, Cash Transactions, and Equity Summary in Base.
2. Enable the Flex Web Service and generate its token.
3. Set `IBKR_FLEX_TOKEN` and `IBKR_FLEX_QUERY_IDS` (comma-separated query ids), then restart the worker.
4. Select **Synchroniser** on the IBKR card. IBKR can take a few minutes to generate a statement, so the worker polls it for up to `IBKR_FLEX_STATEMENT_WAIT_MS` (default 2.5 min). If the statement is still not ready, the card shows "Relevé IBKR pas encore prêt", and a later **Relancer** usually succeeds.

### Binance (read-only)

1. Create an API key with **Enable Reading** only. Leave trading, withdrawals, transfers, margin, futures, and every other write permission off, and restrict the key to your IP when you can.
2. Set `BINANCE_SPOT_API_KEY` and `BINANCE_SPOT_API_SECRET`, restart the worker, then select **Synchroniser** on the Binance card.

## Ledger backfill

After the first bank and investment syncs, fill the point-in-time ledger from the provider tables once. Run it from the repository root, where Bun reads the root `.env`:

```sh
bun scripts/ledger-backfill.ts --dry-run
bun scripts/ledger-backfill.ts
```

The backfill is insert-only and idempotent: a second run inserts nothing. Later syncs write to the ledger by themselves.

## Troubleshooting

- **`DATABASE_URL is missing`.** Run the command from the repository root, and check that `.env` defines `DATABASE_URL`.
- **API or worker cannot reach PostgreSQL, Redis, or Neo4j.** A URL still uses a Docker hostname, or a port does not match the one Compose publishes.
- **Login returns to the sign-in page.** Unset `NODE_ENV=production`, and open the app on `http://localhost:3000`.
