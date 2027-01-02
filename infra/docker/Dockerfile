# syntax=docker/dockerfile:1.7

ARG NODE_VERSION=24.21.0
ARG BUN_VERSION=1.4.2
ARG PNPM_VERSION=11.28.0
ARG GIT_SHA=unknown
ARG GIT_TAG=unknown
ARG BUILD_TIME=unknown
# CHESS LAB engine stack (worker only). chess-core follows crates/chess-core/rust-toolchain.toml.
ARG RUST_VERSION=1.96.1
ARG ALPINE_VERSION=3.22
# Official Stockfish release asset, verified against the sha256 digest GitHub publishes for it.
ARG STOCKFISH_TAG=sf_19
ARG STOCKFISH_ASSET=stockfish-linux-x86-64-universal.tar.gz
ARG STOCKFISH_SHA256=9defc0d4e55d49c65a6d042f3e571a39fcea499ade6dbe741b53b8c65e03611f

FROM node:${NODE_VERSION}-alpine AS pnpm-base
ARG PNPM_VERSION
ENV PNPM_HOME=/pnpm
ENV PATH=${PNPM_HOME}:${PATH}
WORKDIR /app
# pnpm is installed from its npm package at the exact pinned version (corepack is
# deprecated in Node 24 and removed later).
RUN npm install -g pnpm@${PNPM_VERSION} && pnpm --version

FROM pnpm-base AS manifests
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY apps/worker/package.json apps/worker/package.json
COPY packages/ai/package.json packages/ai/package.json
COPY packages/api-contract/package.json packages/api-contract/package.json
COPY packages/broker/package.json packages/broker/package.json
COPY packages/chess/package.json packages/chess/package.json
COPY packages/config-ts/package.json packages/config-ts/package.json
COPY packages/db/package.json packages/db/package.json
COPY packages/env/package.json packages/env/package.json
COPY packages/external-investments/package.json packages/external-investments/package.json
COPY packages/finance-engine/package.json packages/finance-engine/package.json
COPY packages/home/package.json packages/home/package.json
COPY packages/integrations/package.json packages/integrations/package.json
COPY packages/market-data/package.json packages/market-data/package.json
COPY packages/powens/package.json packages/powens/package.json
COPY packages/prelude/package.json packages/prelude/package.json
COPY packages/provider-contract/package.json packages/provider-contract/package.json
COPY packages/provider-runtime/package.json packages/provider-runtime/package.json
COPY packages/redis/package.json packages/redis/package.json
COPY packages/rift/package.json packages/rift/package.json
COPY packages/styled-system/package.json packages/styled-system/package.json
COPY packages/ui/package.json packages/ui/package.json

FROM manifests AS deps
# The styled-system `prepare` script runs `panda codegen` during the install; it
# needs the Panda config, the preset sources and the tsconfig chain the config
# loader reads (codegen does not scan `include`).
COPY packages/config-ts packages/config-ts
COPY packages/styled-system packages/styled-system
RUN pnpm install --frozen-lockfile

FROM deps AS build-web
COPY . .
ARG VITE_APP_TITLE=finance-os
ARG VITE_API_BASE_URL=/api
ARG VITE_POWENS_SYNC_COOLDOWN_UI_ENABLED=true
ARG VITE_POWENS_SYNC_COOLDOWN_UI_SECONDS=300
ARG VITE_DASHBOARD_HEALTH_SIGNALS_ENABLED=true
ARG VITE_DASHBOARD_HEALTH_GLOBAL_INDICATOR_ENABLED=true
ARG VITE_DASHBOARD_HEALTH_WIDGET_BADGES_ENABLED=true
ENV NODE_ENV=production
ENV VITE_APP_TITLE=${VITE_APP_TITLE}
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}
ENV VITE_POWENS_SYNC_COOLDOWN_UI_ENABLED=${VITE_POWENS_SYNC_COOLDOWN_UI_ENABLED}
ENV VITE_POWENS_SYNC_COOLDOWN_UI_SECONDS=${VITE_POWENS_SYNC_COOLDOWN_UI_SECONDS}
ENV VITE_DASHBOARD_HEALTH_SIGNALS_ENABLED=${VITE_DASHBOARD_HEALTH_SIGNALS_ENABLED}
ENV VITE_DASHBOARD_HEALTH_GLOBAL_INDICATOR_ENABLED=${VITE_DASHBOARD_HEALTH_GLOBAL_INDICATOR_ENABLED}
ENV VITE_DASHBOARD_HEALTH_WIDGET_BADGES_ENABLED=${VITE_DASHBOARD_HEALTH_WIDGET_BADGES_ENABLED}
RUN pnpm --filter @finance-os/web build

FROM manifests AS deps-api
RUN pnpm install --frozen-lockfile --prod --filter @finance-os/api...

FROM deps-api AS bundle-api
COPY apps/api apps/api
COPY packages/ai packages/ai
COPY packages/api-contract packages/api-contract
COPY packages/broker packages/broker
COPY packages/chess packages/chess
COPY packages/db packages/db
COPY packages/env packages/env
COPY packages/external-investments packages/external-investments
COPY packages/finance-engine packages/finance-engine
COPY packages/home packages/home
COPY packages/integrations packages/integrations
COPY packages/powens packages/powens
COPY packages/prelude packages/prelude
COPY packages/provider-contract packages/provider-contract
COPY packages/provider-runtime packages/provider-runtime
COPY packages/redis packages/redis
COPY packages/rift packages/rift
COPY infra/docker infra/docker

FROM oven/bun:${BUN_VERSION}-alpine AS api
ARG GIT_SHA
ARG GIT_TAG
ARG BUILD_TIME
ENV NODE_ENV=production \
    API_HOST=0.0.0.0 \
    API_PORT=3001 \
    HEALTHCHECK_URL=http://127.0.0.1:3001/health \
    GIT_SHA=${GIT_SHA} \
    GIT_TAG=${GIT_TAG} \
    BUILD_TIME=${BUILD_TIME}
WORKDIR /app
RUN addgroup -S app && adduser -S app -G app
COPY --from=bundle-api --chown=app:app /app/node_modules ./node_modules
COPY --from=bundle-api --chown=app:app /app/apps/api ./apps/api
COPY --from=bundle-api --chown=app:app /app/packages/ai ./packages/ai
COPY --from=bundle-api --chown=app:app /app/packages/api-contract ./packages/api-contract
COPY --from=bundle-api --chown=app:app /app/packages/broker ./packages/broker
COPY --from=bundle-api --chown=app:app /app/packages/chess ./packages/chess
COPY --from=bundle-api --chown=app:app /app/packages/db ./packages/db
COPY --from=bundle-api --chown=app:app /app/packages/env ./packages/env
COPY --from=bundle-api --chown=app:app /app/packages/external-investments ./packages/external-investments
COPY --from=bundle-api --chown=app:app /app/packages/finance-engine ./packages/finance-engine
COPY --from=bundle-api --chown=app:app /app/packages/home ./packages/home
COPY --from=bundle-api --chown=app:app /app/packages/integrations ./packages/integrations
COPY --from=bundle-api --chown=app:app /app/packages/powens ./packages/powens
COPY --from=bundle-api --chown=app:app /app/packages/prelude ./packages/prelude
COPY --from=bundle-api --chown=app:app /app/packages/provider-contract ./packages/provider-contract
COPY --from=bundle-api --chown=app:app /app/packages/provider-runtime ./packages/provider-runtime
COPY --from=bundle-api --chown=app:app /app/packages/redis ./packages/redis
COPY --from=bundle-api --chown=app:app /app/packages/rift ./packages/rift
COPY --from=bundle-api --chown=app:app /app/infra/docker ./infra/docker
RUN chmod +x ./infra/docker/entrypoints/api-entrypoint.sh
USER app
EXPOSE 3001
ENTRYPOINT ["./infra/docker/entrypoints/api-entrypoint.sh"]

# chess-core (MIT, Rust): static musl release binary, built with the locked dependency set.
FROM rust:${RUST_VERSION}-alpine${ALPINE_VERSION} AS build-chess-core
WORKDIR /src
RUN apk add --no-cache musl-dev
# Manifest, lockfile and sources only: the image already is the pinned toolchain
# (RUST_VERSION), and rust-toolchain.toml would make rustup fetch clippy and rustfmt.
COPY crates/chess-core/Cargo.toml crates/chess-core/Cargo.lock ./
COPY crates/chess-core/src ./src
RUN cargo build --release --locked --bin chess-core \
    && install -D -m 0755 target/release/chess-core /out/chess-core

# Stockfish (GPL-3.0): the unmodified official binary, run by chess-core as a separate
# process and never linked. The download fails the build unless its sha256 matches.
FROM alpine:${ALPINE_VERSION} AS stockfish
ARG STOCKFISH_TAG
ARG STOCKFISH_ASSET
ARG STOCKFISH_SHA256
ADD --checksum=sha256:${STOCKFISH_SHA256} \
    https://github.com/official-stockfish/Stockfish/releases/download/${STOCKFISH_TAG}/${STOCKFISH_ASSET} \
    /tmp/stockfish.tar.gz
COPY infra/docker/chess/STOCKFISH-SOURCE.txt /out/SOURCE.txt
RUN mkdir /tmp/sf && tar -xzf /tmp/stockfish.tar.gz -C /tmp/sf \
    && bin="$(find /tmp/sf -type f -name 'stockfish*' -perm -100 | head -n 1)" \
    && license="$(find /tmp/sf -type f -name 'Copying.txt' | head -n 1)" \
    && test -n "$bin" && test -n "$license" \
    && install -D -m 0755 "$bin" /out/stockfish \
    && install -m 0644 "$license" /out/Copying.txt \
    && echo "${STOCKFISH_TAG} ${STOCKFISH_ASSET} sha256:${STOCKFISH_SHA256}" > /out/VERSION

# The official Stockfish binary needs glibc, which Alpine does not have. Its loader and the two
# libraries it uses live in their own paths, next to musl.
FROM debian:bookworm-slim AS glibc

FROM manifests AS deps-worker
RUN pnpm install --frozen-lockfile --prod --filter @finance-os/worker...

FROM deps-worker AS bundle-worker
COPY apps/worker apps/worker
COPY packages/ai packages/ai
COPY packages/chess packages/chess
COPY packages/db packages/db
COPY packages/env packages/env
COPY packages/external-investments packages/external-investments
COPY packages/finance-engine packages/finance-engine
COPY packages/home packages/home
COPY packages/integrations packages/integrations
COPY packages/market-data packages/market-data
COPY packages/powens packages/powens
COPY packages/prelude packages/prelude
COPY packages/provider-contract packages/provider-contract
COPY packages/provider-runtime packages/provider-runtime
COPY packages/redis packages/redis
COPY packages/rift packages/rift
COPY infra/docker infra/docker

FROM oven/bun:${BUN_VERSION}-alpine AS worker
ARG GIT_SHA
ARG GIT_TAG
ARG BUILD_TIME
ENV NODE_ENV=production \
    WORKER_HEALTHCHECK_FILE=/tmp/worker-heartbeat \
    WORKER_HEALTHCHECK_MAX_AGE_MS=120000 \
    GIT_SHA=${GIT_SHA} \
    GIT_TAG=${GIT_TAG} \
    BUILD_TIME=${BUILD_TIME}
WORKDIR /app
RUN addgroup -S app && adduser -S app -G app
RUN mkdir -p /var/run/finance-os \
    && touch /var/run/finance-os/.keep \
    && chown -R app:app /var/run/finance-os \
    && chmod 0755 /var/run/finance-os \
    && mkdir -p /var/lib/finance-os/registers \
    && chown -R app:app /var/lib/finance-os
COPY --from=bundle-worker --chown=app:app /app/node_modules ./node_modules
COPY --from=bundle-worker --chown=app:app /app/apps/worker ./apps/worker
COPY --from=bundle-worker --chown=app:app /app/packages/ai ./packages/ai
COPY --from=bundle-worker --chown=app:app /app/packages/chess ./packages/chess
COPY --from=bundle-worker --chown=app:app /app/packages/db ./packages/db
COPY --from=bundle-worker --chown=app:app /app/packages/env ./packages/env
COPY --from=bundle-worker --chown=app:app /app/packages/external-investments ./packages/external-investments
COPY --from=bundle-worker --chown=app:app /app/packages/finance-engine ./packages/finance-engine
COPY --from=bundle-worker --chown=app:app /app/packages/home ./packages/home
COPY --from=bundle-worker --chown=app:app /app/packages/integrations ./packages/integrations
COPY --from=bundle-worker --chown=app:app /app/packages/market-data ./packages/market-data
COPY --from=bundle-worker --chown=app:app /app/packages/powens ./packages/powens
COPY --from=bundle-worker --chown=app:app /app/packages/prelude ./packages/prelude
COPY --from=bundle-worker --chown=app:app /app/packages/provider-contract ./packages/provider-contract
COPY --from=bundle-worker --chown=app:app /app/packages/provider-runtime ./packages/provider-runtime
COPY --from=bundle-worker --chown=app:app /app/packages/redis ./packages/redis
COPY --from=bundle-worker --chown=app:app /app/packages/rift ./packages/rift
COPY --from=bundle-worker --chown=app:app /app/infra/docker ./infra/docker
# CHESS LAB engines: inert unless CHESS_ANALYSIS_ENABLED=true (paths set in compose).
COPY --from=build-chess-core /out/chess-core /opt/chess/bin/chess-core
COPY --from=stockfish /out/ /opt/chess/stockfish/
COPY --from=glibc /lib64/ld-linux-x86-64.so.2 /lib64/ld-linux-x86-64.so.2
COPY --from=glibc /lib/x86_64-linux-gnu/libc.so.6 /lib/x86_64-linux-gnu/libm.so.6 /lib/x86_64-linux-gnu/
# Fail the build if either binary cannot run on this image.
RUN echo quit | /opt/chess/stockfish/stockfish > /dev/null \
    && /opt/chess/bin/chess-core 2>&1 | grep -q 'usage: chess-core'
RUN chmod +x ./infra/docker/entrypoints/worker-entrypoint.sh
USER app
ENTRYPOINT ["./infra/docker/entrypoints/worker-entrypoint.sh"]

FROM node:${NODE_VERSION}-alpine AS web
ARG GIT_SHA
ARG GIT_TAG
ARG BUILD_TIME
ENV NODE_ENV=production \
    NITRO_HOST=0.0.0.0 \
    NITRO_PORT=3000 \
    PORT=3000 \
    HEALTHCHECK_URL=http://127.0.0.1:3000 \
    GIT_SHA=${GIT_SHA} \
    GIT_TAG=${GIT_TAG} \
    BUILD_TIME=${BUILD_TIME}
WORKDIR /app
RUN addgroup -S app && adduser -S app -G app
COPY --from=build-web --chown=app:app /app/apps/web/.output ./apps/web/.output
COPY --from=build-web --chown=app:app /app/infra/docker ./infra/docker
RUN chmod +x ./infra/docker/entrypoints/web-entrypoint.sh
USER app
EXPOSE 3000
ENTRYPOINT ["./infra/docker/entrypoints/web-entrypoint.sh"]
