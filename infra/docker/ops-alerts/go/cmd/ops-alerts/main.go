// Command ops-alerts is the Go port of infra/docker/ops-alerts/monitor.mjs: it polls
// health endpoints, the worker heartbeat, disk capacity and backup freshness, and posts
// state transitions to a Discord-compatible webhook. SIGTERM stops it cleanly.
package main

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"finance-os/ops-alerts/internal/alerts"
	"finance-os/ops-alerts/internal/monitor"
)

// aliveFile is on the container tmpfs (/tmp): the loop marks it, `ops-alerts healthcheck` reads it.
const aliveFile = "/tmp/ops-alerts-alive"

func main() {
	if len(os.Args) > 1 && os.Args[1] == "healthcheck" {
		os.Exit(healthcheck(os.LookupEnv, os.ReadFile, time.Now(), aliveFile, os.Stderr))
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, os.Interrupt)
	err := run(ctx, os.LookupEnv, os.Stdout, os.Stderr, aliveFile)
	stop()
	if err != nil {
		fmt.Fprintf(os.Stderr, "[ops-alerts] %v\n", err)
		os.Exit(1)
	}
}

// healthcheck exits 0 while the loop marked itself recently: two poll intervals plus a
// minute of slack (an iteration can spend several HTTP timeouts), and a minute when idle.
func healthcheck(lookup alerts.LookupEnv, readFile func(string) ([]byte, error), now time.Time, path string, stderr io.Writer) int {
	config, err := alerts.LoadConfig(lookup)
	if err != nil {
		fmt.Fprintf(stderr, "[ops-alerts] healthcheck: %v\n", err)
		return 1
	}
	maxAge := 2*config.PollInterval + time.Minute
	if !config.Enabled {
		maxAge = 2*time.Minute + time.Minute
	}
	if err := monitor.CheckAlive(readFile, now, path, maxAge); err != nil {
		fmt.Fprintf(stderr, "[ops-alerts] healthcheck: %v\n", err)
		return 1
	}
	return 0
}

func run(ctx context.Context, lookup alerts.LookupEnv, stdout, stderr io.Writer, alivePath string) error {
	config, err := alerts.LoadConfig(lookup)
	if err != nil {
		return err
	}
	logger := monitor.NewLogger(stdout, stderr)
	aliveFailed := false
	return monitor.New(config, monitor.Deps{
		// Per-request deadlines come from contexts; the transport is shared and reused.
		Client:   &http.Client{},
		Now:      time.Now,
		ReadFile: os.ReadFile,
		Disk:     monitor.StatDisk,
		Logger:   logger,
		Alive: func(now time.Time) {
			err := os.WriteFile(alivePath, []byte(strconv.FormatInt(now.UnixMilli(), 10)), 0o600)
			if err != nil && !aliveFailed {
				aliveFailed = true // logged once: the healthcheck will report it from then on
				logger.Error("ops-alerts cannot write its alive mark", "aliveFile", alivePath, "error", err.Error())
			}
		},
	}).Run(ctx)
}
