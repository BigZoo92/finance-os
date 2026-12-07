# Go port of the ops-alerts monitor (pilot; production still runs monitor.mjs in the
# api image). Static binary on distroless: CA certificates included for an HTTPS
# webhook, no shell, non-root user.
FROM golang:1.27-alpine AS build
WORKDIR /src
COPY go.mod ./
COPY cmd ./cmd
COPY internal ./internal
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/ops-alerts ./cmd/ops-alerts

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/ops-alerts /ops-alerts
USER nonroot:nonroot
ENTRYPOINT ["/ops-alerts"]
