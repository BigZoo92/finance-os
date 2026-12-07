package main

import (
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"finance-os/ops-alerts/internal/alerts"
	"finance-os/ops-alerts/internal/monitor"
)

func env(values map[string]string) alerts.LookupEnv {
	return func(key string) (string, bool) { value, ok := values[key]; return value, ok }
}

func TestRunRefusesEnabledAlertingWithoutWebhook(t *testing.T) {
	err := run(context.Background(), env(map[string]string{"ALERTS_ENABLED": "true"}), io.Discard, io.Discard, "")
	if !errors.Is(err, alerts.ErrMissingWebhook) {
		t.Fatalf("err = %v", err)
	}
}

func TestRunNeverEchoesMalformedWebhookHeaders(t *testing.T) {
	err := run(context.Background(), env(map[string]string{"ALERTS_WEBHOOK_HEADERS_JSON": "{Bearer s3cret"}), io.Discard, io.Discard, "")
	if err == nil || strings.Contains(err.Error(), "s3cret") {
		t.Fatalf("err = %v", err)
	}
}

func TestRunStopsWhenTheContextEnds(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	if err := run(ctx, env(nil), io.Discard, io.Discard, ""); err != nil {
		t.Fatalf("err = %v", err)
	}
}

func TestHealthcheckFollowsTheAliveMark(t *testing.T) {
	now := time.Date(2026, 12, 7, 12, 0, 0, 0, time.UTC)
	mark := func(age time.Duration) func(string) ([]byte, error) {
		return func(string) ([]byte, error) {
			return []byte(strconv.FormatInt(now.Add(-age).UnixMilli(), 10)), nil
		}
	}
	enabled := env(map[string]string{"ALERTS_ENABLED": "true", "ALERTS_WEBHOOK_URL": "http://hook.invalid/x", "ALERTS_POLL_INTERVAL_MS": "30000"})
	if code := healthcheck(enabled, mark(90*time.Second), now, "/tmp/alive", io.Discard); code != 0 {
		t.Errorf("fresh enough mark: exit %d", code)
	}
	if code := healthcheck(enabled, mark(3*time.Minute), now, "/tmp/alive", io.Discard); code != 1 {
		t.Errorf("stale mark: exit %d", code)
	}
	if code := healthcheck(env(nil), mark(150*time.Second), now, "/tmp/alive", io.Discard); code != 0 {
		t.Errorf("idle monitor marks once a minute: exit %d", code)
	}
}

func TestRunWritesTheAliveMark(t *testing.T) {
	path := filepath.Join(t.TempDir(), "alive")
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	if err := run(ctx, env(nil), io.Discard, io.Discard, path); err != nil {
		t.Fatalf("err = %v", err)
	}
	if err := monitor.CheckAlive(os.ReadFile, time.Now(), path, time.Minute); err != nil {
		t.Fatalf("alive mark: %v", err)
	}
}
