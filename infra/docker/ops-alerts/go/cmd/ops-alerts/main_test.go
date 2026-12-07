package main

import (
	"context"
	"errors"
	"io"
	"strings"
	"testing"
	"time"

	"finance-os/ops-alerts/internal/alerts"
)

func env(values map[string]string) alerts.LookupEnv {
	return func(key string) (string, bool) { value, ok := values[key]; return value, ok }
}

func TestRunRefusesEnabledAlertingWithoutWebhook(t *testing.T) {
	err := run(context.Background(), env(map[string]string{"ALERTS_ENABLED": "true"}), io.Discard, io.Discard)
	if !errors.Is(err, alerts.ErrMissingWebhook) {
		t.Fatalf("err = %v", err)
	}
}

func TestRunNeverEchoesMalformedWebhookHeaders(t *testing.T) {
	err := run(context.Background(), env(map[string]string{"ALERTS_WEBHOOK_HEADERS_JSON": "{Bearer s3cret"}), io.Discard, io.Discard)
	if err == nil || strings.Contains(err.Error(), "s3cret") {
		t.Fatalf("err = %v", err)
	}
}

func TestRunStopsWhenTheContextEnds(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	if err := run(ctx, env(nil), io.Discard, io.Discard); err != nil {
		t.Fatalf("err = %v", err)
	}
}
