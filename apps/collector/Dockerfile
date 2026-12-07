# collector (production): static Go binary on distroless. CA certificates included for
# HTTPS to api.chess.com, *.api.riotgames.com and ddragon.leagueoflegends.com; no shell,
# non-root (uid 65532). The healthcheck is the binary itself (`/collector healthcheck`).
# Build context: apps/collector. Cross-compiled on the build host for the target platform.
FROM --platform=$BUILDPLATFORM golang:1.27.4-alpine AS build
ARG TARGETOS=linux
ARG TARGETARCH=amd64
ARG VERSION=dev
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download && go mod verify
COPY cmd ./cmd
COPY internal ./internal
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH \
    go build -trimpath -ldflags="-s -w -X main.version=${VERSION}" -o /out/collector ./cmd/collector

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/collector /collector
USER nonroot:nonroot
EXPOSE 8090
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 CMD ["/collector", "healthcheck"]
ENTRYPOINT ["/collector"]
CMD ["serve"]
