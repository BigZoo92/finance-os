package alerts

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// Config is the monitor configuration read from the ALERTS_* environment.
type Config struct {
	Enabled                  bool
	PollInterval             time.Duration
	WebhookURL               string
	WebhookHeaders           map[string]string
	HTTPTimeout              time.Duration
	FiveXxWindowMs           float64
	FiveXxThreshold          float64
	HealthFailureThreshold   float64
	DiskFreePercentThreshold float64
	WorkerHeartbeatFile      string
	WorkerStaleAfterMs       float64
	FiveXxProbeURLs          []string
	HealthProbeURLs          []string
	DiskPaths                []string
	BackupStatusFile         string
	BackupMaxAgeMs           float64
	RestoreVerifyMaxAgeMs    float64
}

// LookupEnv is os.LookupEnv; injected for tests.
type LookupEnv func(key string) (string, bool)

// ErrMissingWebhook means alerting is enabled without a webhook URL.
var ErrMissingWebhook = errors.New("ALERTS_WEBHOOK_URL is required when ALERTS_ENABLED=true")

func parseTargets(raw string, fallback []string) []string {
	if strings.TrimSpace(raw) == "" {
		return fallback
	}
	var targets []string
	for _, entry := range strings.Split(raw, ",") {
		if entry = strings.TrimSpace(entry); entry != "" {
			targets = append(targets, entry)
		}
	}
	return targets
}

func millis(ms float64) time.Duration { return time.Duration(ms * float64(time.Millisecond)) }

// firstDefined mirrors JavaScript `a ?? b`: an empty but set variable counts as defined.
func firstDefined(lookup LookupEnv, keys ...string) (string, bool) {
	for _, key := range keys {
		if value, ok := lookup(key); ok {
			return value, true
		}
	}
	return "", false
}

// LoadConfig reads the environment with the Node monitor's defaults and fallbacks.
func LoadConfig(lookup LookupEnv) (Config, error) {
	get := func(key string) string { value, _ := lookup(key); return value }
	headers, err := ParseHeaderEntries(get("ALERTS_WEBHOOK_HEADERS_JSON"))
	if err != nil {
		return Config{}, err
	}
	heartbeatFile, ok := firstDefined(lookup, "ALERTS_WORKER_HEARTBEAT_FILE", "WORKER_HEALTHCHECK_FILE")
	if !ok {
		heartbeatFile = "/var/run/finance-os/worker-heartbeat"
	}
	staleAfter, _ := firstDefined(lookup, "ALERTS_WORKER_STALE_AFTER_MS", "WORKER_HEALTHCHECK_MAX_AGE_MS")

	config := Config{
		Enabled:                  ParseBooleanEnv(get("ALERTS_ENABLED"), false),
		PollInterval:             millis(ParsePositiveNumberEnv(get("ALERTS_POLL_INTERVAL_MS"), 30_000)),
		WebhookURL:               strings.TrimSpace(get("ALERTS_WEBHOOK_URL")),
		WebhookHeaders:           headers,
		HTTPTimeout:              millis(ParsePositiveNumberEnv(get("ALERTS_HTTP_TIMEOUT_MS"), 5_000)),
		FiveXxWindowMs:           ParsePositiveNumberEnv(get("ALERTS_5XX_WINDOW_MS"), Default5xxWindowMs),
		FiveXxThreshold:          ParsePositiveNumberEnv(get("ALERTS_5XX_THRESHOLD"), Default5xxThreshold),
		HealthFailureThreshold:   ParsePositiveNumberEnv(get("ALERTS_HEALTHCHECK_FAILURE_THRESHOLD"), DefaultHealthFailureThreshold),
		DiskFreePercentThreshold: ParsePositiveNumberEnv(get("ALERTS_DISK_FREE_PERCENT_THRESHOLD"), DefaultDiskFreePercentThreshold),
		WorkerHeartbeatFile:      heartbeatFile,
		WorkerStaleAfterMs:       ParsePositiveNumberEnv(staleAfter, 120_000),
		FiveXxProbeURLs: parseTargets(get("ALERTS_5XX_PROBE_URLS"), []string{
			"http://web:3000/api/auth/me",
			"http://web:3000/api/dashboard/summary?range=30d",
		}),
		HealthProbeURLs: parseTargets(get("ALERTS_HEALTHCHECK_URLS"), []string{
			"http://web:3000/healthz",
			"http://finance-os-api:3001/health",
		}),
		DiskPaths:             parseTargets(get("ALERTS_DISK_PATHS"), []string{"/mnt/postgres", "/mnt/redis"}),
		BackupStatusFile:      strings.TrimSpace(get("ALERTS_BACKUP_STATUS_FILE")),
		BackupMaxAgeMs:        ParsePositiveNumberEnv(get("ALERTS_BACKUP_MAX_AGE_HOURS"), 26) * 3_600_000,
		RestoreVerifyMaxAgeMs: ParsePositiveNumberEnv(get("ALERTS_RESTORE_VERIFY_MAX_AGE_DAYS"), 8) * 86_400_000,
	}
	if config.Enabled && config.WebhookURL == "" {
		return Config{}, ErrMissingWebhook
	}
	return config, nil
}

// ParseHeaderEntries parses ALERTS_WEBHOOK_HEADERS_JSON. Errors never quote the value:
// it usually holds an Authorization secret.
func ParseHeaderEntries(raw string) (map[string]string, error) {
	headers := map[string]string{}
	if strings.TrimSpace(raw) == "" {
		return headers, nil
	}
	var parsed any
	if err := json.Unmarshal([]byte(raw), &parsed); err != nil {
		return nil, errors.New("ALERTS_WEBHOOK_HEADERS_JSON is invalid: not valid JSON (value not shown)")
	}
	object, ok := parsed.(map[string]any)
	if !ok {
		return nil, errors.New("ALERTS_WEBHOOK_HEADERS_JSON is invalid: headers must be a JSON object")
	}
	for key, value := range object {
		if text, ok := value.(string); ok && text != "" {
			headers[key] = text
		}
	}
	return headers, nil
}

// PostWebhook delivers one alert within timeout, so a hanging receiver cannot stall
// the monitor loop.
func PostWebhook(ctx context.Context, client *http.Client, url string, headers map[string]string, payload Payload, timeout time.Duration) error {
	body, err := MarshalJSON(payload)
	if err != nil {
		return fmt.Errorf("encode webhook payload: %w", err)
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewBufferString(body))
	if err != nil {
		return fmt.Errorf("build webhook request: %w", err)
	}
	request.Header.Set("content-type", "application/json; charset=utf-8")
	for key, value := range headers {
		request.Header.Set(key, value)
	}
	response, err := client.Do(request)
	if err != nil {
		return fmt.Errorf("post webhook: %w", WithoutURL(err))
	}
	defer response.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(response.Body, 1<<16))
	if response.StatusCode < 200 || response.StatusCode > 299 {
		return fmt.Errorf("webhook returned %d", response.StatusCode)
	}
	return nil
}

// WithoutURL drops the request URL that net/http puts in transport errors. A webhook URL
// carries its secret token in the path (Discord), so it must never reach a log line.
func WithoutURL(err error) error {
	var urlError *url.Error
	if errors.As(err, &urlError) {
		return urlError.Err
	}
	return err
}
