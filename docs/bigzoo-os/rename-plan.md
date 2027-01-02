# BigZoo-OS rename plan (P-01, P-10)

The product identity is BigZoo-OS; Finance stays the name of the financial domain. The
rebrand shipped in the web app is user facing only (title, manifest, shell, login, README,
`DESIGN.md`). Every identifier below keeps its current name until the owner runs the steps
in this plan. Nothing here is automated: renaming a running identifier can orphan data or
break a login, so each row says who changes it and how to roll back.

Inventory made with `rg -i "finance[-_ ]os"` over `.github/`, `docker-compose*.yml`,
`infra/`, `apps/`, `packages/` and the git remote (owner and repository name only).

## 1. Changes automatically when the GitHub repository is renamed

| Identifier | Today | After a rename to `BigZoo92/bigzoo-os` | Action |
|---|---|---|---|
| Git remote URL | `BigZoo92/finance-os` | GitHub redirects the old URL indefinitely | Optional: `git remote set-url origin <new url>` on each clone |
| `${{ github.repository }}` in workflows | not used | n/a | none |
| Workflow runs, issues, PRs, stars | under the old name | moved with the repository | none |
| GHCR package to repository link | packages linked to the repository | link follows the rename | none |

GitHub does **not** rename container packages, repository variables or secrets, deploy
targets or anything outside GitHub.

## 2. Must stay as is (renaming breaks data or sessions)

| Identifier | Where | Why it stays |
|---|---|---|
| Compose project `name: finance-os-prod` | `docker-compose.prod.yml` | Docker prefixes volumes with it (`finance-os-prod_postgres_data`, `..._redis_data`, `..._worker_run_v2`, `..._knowledge_*`, `..._regulatory_registers_raw`). A new project name starts on empty volumes. |
| Postgres database and role `finance_os` | compose defaults, `.env` on the host | Data lives there; a rename is a migration, not a find and replace. |
| Session cookie `finance_os_session` | `apps/api/src/auth/session.ts` | A rename logs the owner out once; no benefit. |
| Browser keys `finance-os-theme`, `finance-os-access-token`, `finance-os-debug-token` | `apps/web/src/lib/theme.ts`, `apps/web/src/lib/api-proxy.ts` | Local preferences and server-to-server header names; renaming resets them silently. |
| Docker network `finance_os_internal`, service host `finance-os-api` | compose | Internal DNS name used by `API_INTERNAL_URL` and ops alerts. |
| Container paths `/var/run/finance-os`, `/var/lib/finance-os/registers` | compose, worker | Mounted volumes and heartbeat file paths. |
| Qdrant collection `finance_os_knowledge` | compose default | Existing vectors. |
| Workspace scope `@finance-os/*` | every `package.json` | Internal import scope; the client bundle check also matches it. |
| PWA `id: "/"` | `apps/web/public/manifest.json` | Unchanged on purpose: a new id makes installed apps a different app. `name` and `short_name` already say BigZoo-OS. |
| `IBKR_FLEX_USER_AGENT` default `Finance-OS External Investments/1.0` | compose | Provider-facing identifier; change only with the provider settings in view. |

## 3. Owner changes (outside the repository or lead-owned files)

| Step | Where | Change | Rollback |
|---|---|---|---|
| 1 | GitHub | Rename the repository to `bigzoo-os` (Settings, General) | Rename back; redirects keep working |
| 2 | GitHub repository variable `VITE_APP_TITLE` | Set to `BigZoo-OS`, or remove it (the app default is `BigZoo-OS`) | Restore the previous value |
| 3 | `.github/workflows/release.yml` and `docker-compose.prod.yml` | Default `VITE_APP_TITLE` from `finance-os` to `BigZoo-OS` (lead patch) | Revert the commit |
| 4 | GHCR images `finance-os-{web,api,worker,knowledge-service,quant-service,ops-alerts}` | Keep. To rename: set repository variable `GHCR_IMAGE_NAME` to the new base, publish one release, then update the package list in `.github/workflows/ghcr-cleanup.yml`. Old packages stay pullable for rollback. | Point `GHCR_IMAGE_NAME` back and redeploy the previous tag |
| 5 | Dokploy | Compose app name and `DOKPLOY_COMPOSE_ID` stay. Only the display name may change in the Dokploy UI. Never change the compose project name (section 2). | n/a |
| 6 | Public URL `finance-os.enzogivernaud.fr` | Optional new host (for example `bigzoo-os.enzogivernaud.fr`): add the DNS record and the proxy host, then update `release.yml` `environment.url` and `SMOKE_BASE_URL`, `APP_URL`, `WEB_URL`, `WEB_ORIGIN` on the host. Keep the old host as a redirect. | Remove the new host, keep the old one |
| 7 | Powens callback | If the host changes: register the new redirect URI in the Powens console first, then set `POWENS_REDIRECT_URI_PROD`. Keep the old URI registered until a connect and a callback have succeeded on the new host. | Switch `POWENS_REDIRECT_URI_PROD` back |
| 8 | Host cron and binaries `finance-os-host-cleanup` | Keep; names are local to the VPS (`infra/dokploy/host-cleanup.sh`). | n/a |

## 4. Order and verification

1. Ship the web rebrand (this branch). Nothing external changes.
2. Rename the GitHub repository; check that `git fetch` works on each clone and that the next
   CI run passes.
3. Optional host change (steps 6 and 7) in one maintenance window; verify login, the Powens
   callback, `pnpm smoke:prod` against the new host and the ops alerts.
4. Optional image rename (step 4) on a normal release; keep the previous release tag for
   rollback.
