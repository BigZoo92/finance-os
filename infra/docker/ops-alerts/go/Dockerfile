# ops-alerts (production): static Go binary on distroless. CA certificates included for the
# HTTPS webhook, no shell, non-root (uid 65532). The healthcheck is the binary itself
# (`/ops-alerts healthcheck`, see docker-compose.prod.yml).
# Cross-compiled on the build host for the target platform (linux/amd64 for the VPS today).
FROM --platform=$BUILDPLATFORM golang:1.27-alpine AS build
ARG TARGETOS=linux
ARG TARGETARCH=amd64
WORKDIR /src
COPY go.mod ./
COPY cmd ./cmd
COPY internal ./internal
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH \
    go build -trimpath -ldflags="-s -w" -o /out/ops-alerts ./cmd/ops-alerts

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/ops-alerts /ops-alerts
USER nonroot:nonroot
ENTRYPOINT ["/ops-alerts"]
