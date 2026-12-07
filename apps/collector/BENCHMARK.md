# Collector benchmark (Q-03): Go versus a TypeScript fetch loop

Measured on 2026-12-07. Reproduce from `apps/collector` with `node bench/run.mjs --runs 5` (add `--ts-runtime bun` where Bun is installed).

## Conditions

- Machine: Apple M5, 10 cores, 24 GiB RAM, macOS 27.2.1; power state and background load not controlled.
- Go 1.27.4 (`-trimpath -ldflags="-s -w"`), Node.js 24.22.2 running `bench/ts/loop.mts` with built-in type stripping.
- **Bun was not measured**: it is not installed for this session. The TypeScript side therefore ran on Node, which the production TypeScript services do not use (they run on Bun). Re-run with `--ts-runtime bun` before drawing a Bun conclusion.
- Docker is not installed on this machine: the image size is not measured (see the estimate below).

## Workload

- `bench/fakeserver` (Go, loopback, no TLS, no compression) serves a PubAPI-shaped account: profile, stats, an archive list of 60 months, and 60 monthly archives of about 512 KiB each (games with PGN and `tcn`). 63 documents, 29.7 MiB stored.
- Go side (`bench/gobench`): the **production** Chess.com collector (`internal/chesscom`, `internal/collect`, `internal/fetch`) with the in-memory store: serial requests, JSON decode with exact numbers, `tcn` removal, canonical encoding, SHA-256, idempotent insert, per-resource cursors. Pacing disabled (`MinGap` 0).
- TypeScript side (`bench/ts/loop.mts`): the same serial walk and the same per-document work (`JSON.parse`, `tcn` removal, sorted-key canonical encoding, SHA-256, in-memory dedupe), without cursors.
- Each implementation: one warm-up run, then 5 runs; the table shows medians. Latency is per request, from send to body fully read. Peak RSS comes from `/usr/bin/time -l`. Startup rows are medians of 10 process runs.

## Results (two consecutive invocations)

| | Go collector pipeline | TypeScript loop (Node 24) |
|---|---|---|
| throughput, docs/s | 359 / 356 | 423 / 401 |
| run wall time, ms | 175 / 176 | 149 / 157 |
| request p50, ms | 0.22 / 0.23 | 0.45 / 0.53 |
| request p95, ms | 0.35 / 0.37 | 1.13 / 1.30 |
| peak RSS, MiB | 72.5 / 72.9 | 221.8 / 222.5 |
| process wall time, empty account (3 tiny requests), ms | 15 / 16 | 189 / 190 |
| bare start: `collector version` versus `node -e 0`, ms | 16 / 17 | 130 / 133 |
| artifact | static binary: 10.9 MiB darwin/arm64, 11.3 MiB linux/amd64 (stripped, pgx included) | `loop.mts` plus the runtime |

## Reading

- **Throughput is not a Go win here.** End to end, the TypeScript loop is about 15 % faster: V8's `JSON.parse` and string building beat `encoding/json` decoding into `map[string]any` and re-encoding. Request latency (network and body read) is lower in Go, so the gap is in the JSON work. For the real workload this does not matter: Chess.com asks for serial access and refreshes at most every 12 to 24 hours, and Riot is bounded by its rate limits (100 requests per 2 minutes on a personal key), so the collector is rate-limited, never CPU-bound.
- **Memory and startup are the Go gains**: about 3× less peak RSS with the same retained data, and a process that starts and finishes an empty run in about 15 ms instead of about 190 ms. Both matter for an always-on daemon on the VPS (compose limit proposed at 128 MiB).
- A cheaper Go path exists if throughput ever matters: keep payloads as `json.RawMessage` when no minimization is needed, or move to `encoding/json/v2`. Not done: no measured need.

## Not measured

- Container image size: no Docker. Estimate, not a measurement: the 11.3 MiB linux binary on `gcr.io/distroless/static-debian12:nonroot` (about 2 MiB), so about 13 to 14 MB; `docker build --platform linux/amd64 -t collector:ci apps/collector` then `docker image ls collector:ci` gives the real value.
- Bun, Linux, and TLS to real hosts (never called from tests or benchmarks).
