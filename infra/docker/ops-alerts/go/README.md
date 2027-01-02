# ops-alerts (Go)

**Status: production.** `docker-compose.prod.yml` runs this binary as the `ops-alerts` service (image `<GHCR_IMAGE_NAME>-ops-alerts:<APP_IMAGE_TAG>`, published by `release.yml`). The previous Bun monitor (`../monitor.mjs` in the API image) stays as the `ops-alerts-bun-rollback` service, at 0 replicas, until it is retired.

## Why this workload

An always-on polling daemon with I/O only (HTTP probes, a heartbeat file, `statfs`, a webhook) is the textbook Go case. It is isolated, already tested, and off the financial path, so a mistake cannot touch money or user data. The port uses the standard library only (`net/http`, `log/slog`, `syscall`, `testing/synctest`), has no dependencies, and shells out to nothing (it uses `statfs` instead of `df`).

## Contract

`../parity/cases.json` is generated from the Node library, which is the oracle (`../parity/generate.mjs`). `monitor.test.mjs` fails when the Node library drifts from it, and `internal/alerts` tests fail when the port disagrees with it. A mutation test on each side confirmed that the guards bite (rounding, HTML escaping, fixture tampering). JavaScript semantics are reproduced on purpose:

- `Number("")` is 0, hex strings parse, and `??` treats an empty variable as set;
- `toFixed(1)` rounds an exact tie up (Go rounds to even);
- `JSON.stringify` key order is kept, and HTML is not escaped.

Accepted differences, which are diagnostics only:

- network error texts (Go's `dial tcp …` against `fetch failed`);
- truncation counts characters rather than UTF-16 units;
- disk KiB comes from `statfs`, rounded up, instead of `df`.

## Measurements (2026-12-07, Apple M3, same workload: 1 s poll, unreachable probes and webhook, real `/` disk, 6 s)

| | Go | Bun (production runtime) | Node |
|---|---|---|---|
| Peak RSS | **11 MiB** | 25 MiB | 60 MiB |
| CPU over 6 s | 0.02 s | 0.06 s | 0.09 s |
| Artifact | 6.2 MiB static binary, **15.2 MB image** (distroless, non-root) | shares the 267 MB API image | n/a |
| Idle container memory | 5 MiB | n/a | n/a |

The image size is not an extra cost today, because ops-alerts reuses the already pulled API image. The gains are memory, isolation (the monitor would no longer depend on the API image being healthy), and a clean SIGTERM shutdown.

## Develop

```sh
cd infra/docker/ops-alerts/go
gofmt -l .            # must print nothing
go vet ./...
go test -race ./...
go run golang.org/x/vuln/cmd/govulncheck@v1.10.0 ./...
node --test ../equivalence.test.mjs   # from the repo root: node --test infra/docker/ops-alerts/equivalence.test.mjs
pnpm exec moon run ops-alerts-go:test   # from the repo root, the same checks through Moon
```

## Gates

- The **required** `ops-alerts (Go)` CI job runs gofmt, vet, race tests, govulncheck, the Node monitor tests, the Node/Go equivalence test and a `linux/amd64` image build. It is in the CI gate.
- `moon ci` also runs the format, vet and test tasks whenever the module is affected.
- `release.yml` publishes the image (`build_and_push_ops_alerts`, `linux/amd64`) only after the reusable CI run passes, and `sync_dokploy` waits for it.

## Equivalence

`../equivalence.test.mjs` runs the real Node monitor and the real Go binary against the same fake probe and webhook servers, through a failure phase (5xx burst, failed health check, missing heartbeat) and a recovery phase.
- It requires the same webhook calls (order, headers, payloads), normalizing only timestamps, ephemeral ports and paths, and measured ages.
- It checks that the webhook secret header never reaches the logs.
- A mutated summary in the port makes it fail.

## Runtime contract

- **Platform:** `linux/amd64` (the VPS, like every other Finance-OS image). The Dockerfile cross-compiles from any build host, using `BUILDPLATFORM` and `TARGETARCH`.
- **User:** distroless `nonroot` (uid 65532). The rootfs is read-only, with `cap_drop: ALL`, `no-new-privileges` and `init` (signals forwarded). The only writable path is the `/tmp` tmpfs.
- **Worker heartbeat:** the worker writes epoch milliseconds atomically, in mode **0644**, in a **0755** directory (`apps/worker/src/heartbeat-file.ts`, `infra/docker/Dockerfile`). ops-alerts mounts that volume read-only.
  - "Others: read" on that single file is the narrowest grant that works without sharing a uid or gid, and the content is only a timestamp.
  - If the file is unreadable, the log says so once (`worker heartbeat file is not readable by the ops-alerts user`) and `worker_stalled` still fires.
- **Healthcheck:** each loop writes `/tmp/ops-alerts-alive`. `/ops-alerts healthcheck` fails when that mark is older than two poll intervals plus one minute (three minutes when alerting is disabled). It needs no shell.
- **Shutdown:** SIGTERM cancels the loop and any delivery in flight, then the process exits 0 in under a second (measured).
- **Memory:** 11 MiB peak RSS, 5 MiB idle. The limit is 64M and 32 pids (the Bun monitor had 256M).
- **Observability:** JSON lines on stdout and stderr with the Node keys (`ts`, `level`, `msg`, `service`). Delivery failures are logged without the webhook URL.

## Migration (the next release deploys it)

Verified locally on 2026-12-07, with placeholders only, no `.env`:
- `docker compose config` renders in default and rollback modes;
- the image builds and runs for `linux/amd64`;
- an integration stack had the real image, nonroot, read-only rootfs, a heartbeat written with umask 077, and a fake webhook:
  - the service became healthy;
  - the 0-replica service did not start;
  - the webhook received the alerts with the authentication header;
  - a 0600 heartbeat was named once in the logs;
  - SIGTERM gave exit 0 in under a second.

After the release is deployed:

1. `docker ps --filter name=ops-alerts`: only `ops-alerts` is running, and it is `(healthy)`. `ops-alerts-bun-rollback` is absent.
2. `docker logs --since 10m <ops-alerts container>`: the line `ops alert monitor started` is there, and `not readable` and `alert delivery failed` are absent.
3. `docker stats --no-stream <ops-alerts container>`: memory is a few MiB.
4. Optionally, to check that Discord delivery works end to end, stop the worker for 3 minutes. A `worker_stalled` alert arrives, then its resolution once the worker is restarted.

**Rollback** (no rebuild, no code change):
1. In the Dokploy environment, set `OPS_ALERTS_GO_REPLICAS=0` and `OPS_ALERTS_BUN_REPLICAS=1`, then redeploy. The Bun monitor runs from the API image of the same tag, with the same environment and mounts.
2. To return to Go, remove both variables (defaults are 1 and 0) and redeploy.

Never set both to 1: every alert would be sent twice. Alert state is kept in memory only, so a switch can resend an open alert once, as any restart does.

Retiring the Bun monitor later means deleting the `ops-alerts-bun-rollback` service. The equivalence test should then compare the port against `parity/cases.json` only.
