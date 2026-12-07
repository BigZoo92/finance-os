# ops-alerts — Go pilot

**Status: pilot.** Production still runs `../monitor.mjs` inside the API image (`docker-compose.prod.yml`, service `ops-alerts`). This module is a behavior-preserving Go port that can replace it when the switch is decided.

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
go run golang.org/x/vuln/cmd/govulncheck@v1.1.4 ./...
pnpm exec moon run ops-alerts-go:test   # from the repo root, same checks through Moon
```

CI runs these checks in the optional `ops-alerts-go` job; it never gates a merge.

## Switch-over gate

`../equivalence.test.mjs` runs the real Node monitor and the real Go binary against the same fake probe and webhook servers, through a failure phase (5xx burst, failed health check, missing heartbeat) and a recovery phase. It requires the same webhook calls in the same order, with the same headers and payloads, after normalizing only timestamps, ephemeral ports and paths, and measured ages. A mutated summary in the port makes it fail. It also checks that the webhook secret header never reaches the logs.

```sh
node --test infra/docker/ops-alerts/equivalence.test.mjs   # needs Go; skipped without it
```

## Switching production (prepared, not done: a deliberate decision)

Prepared and verified on 2026-12-07: equivalence 3 runs out of 3, Go gates green, `govulncheck` clean, image built locally (15.2 MB, `nonroot`, entrypoint `/ops-alerts`), override rendered with `docker compose config`.

1. **Publish the image.** Add a job to `.github/workflows/release.yml` next to the API image, same metadata step, with `context: infra/docker/ops-alerts/go`, `file: infra/docker/ops-alerts/go/Dockerfile` and the `-ops-alerts` image suffix. Nothing is published until that job exists.
2. **Switch.** Deploy with the override layered on the production file: `-f docker-compose.prod.yml -f infra/docker/ops-alerts/go/compose.switch.yml`. It changes only the image, drops the `bun` command and lowers the limits to 64M and 32 pids. Environment, read-only mounts, read-only rootfs, `cap_drop: ALL`, `no-new-privileges` and `init` are inherited.
3. **Watch for one day.**
   - The start line `ops alert monitor started` appears, with the same JSON keys (`service`, `level`, `ts`, `msg`).
   - No `worker_stalled` alert fires right after the start. The Go image runs as uid 65532 and reads the heartbeat written by the worker (uid `app`). That works today because the folder is 0755 and the file 0644 (Node defaults); a stricter umask on the worker would break it.
   - Memory stays far below 64M (`docker stats`).

**Security review (switch delta).**
- Smaller attack surface: distroless static image, no shell or package manager, standard library only, non-root.
- Same network reach: the internal network only.
- Same secrets: the webhook URL and headers come from the environment and are never logged, which the equivalence test asserts.
- Volumes stay read-only. Disk usage comes from `statfs`, so no process is spawned.

**Rollback** (one step, no data involved). Deploy again without the override file: the service returns to the API image and `bun infra/docker/ops-alerts/monitor.mjs`. Both implementations read the same environment and keep their alert state in memory only. A rollback can re-send an open alert once, as any restart does today.
