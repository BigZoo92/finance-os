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
	"syscall"
	"time"

	"finance-os/ops-alerts/internal/alerts"
	"finance-os/ops-alerts/internal/monitor"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, os.Interrupt)
	err := run(ctx, os.LookupEnv, os.Stdout, os.Stderr)
	stop()
	if err != nil {
		fmt.Fprintf(os.Stderr, "[ops-alerts] %v\n", err)
		os.Exit(1)
	}
}

func run(ctx context.Context, lookup alerts.LookupEnv, stdout, stderr io.Writer) error {
	config, err := alerts.LoadConfig(lookup)
	if err != nil {
		return err
	}
	return monitor.New(config, monitor.Deps{
		// Per-request deadlines come from contexts; the transport is shared and reused.
		Client:   &http.Client{},
		Now:      time.Now,
		ReadFile: os.ReadFile,
		Disk:     monitor.StatDisk,
		Logger:   monitor.NewLogger(stdout, stderr),
	}).Run(ctx)
}
