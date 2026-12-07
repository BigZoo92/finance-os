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

## Switching production (not done; a deliberate decision)

1. Publish the image with the release workflow, next to the API image (`-ops-alerts` suffix).
2. In `docker-compose.prod.yml`, set the `ops-alerts` service image to that tag, drop `command:` (the entrypoint is `/ops-alerts`), keep every environment variable, mount and hardening option, and lower the memory limit once observed.
3. Watch one day of logs: the same JSON lines (`service`, `level`, `ts`, `msg`) and the same webhook embeds.

Rollback: restore the previous `image:` and `command: ['bun', 'infra/docker/ops-alerts/monitor.mjs']` and redeploy. Both implementations read the same environment.
