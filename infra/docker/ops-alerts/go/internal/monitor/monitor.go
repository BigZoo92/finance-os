// Package monitor runs the ops-alerts polling loop: probes, state transitions and
// webhook delivery. Decision logic lives in package alerts; side effects are injected
// through Deps so the loop is testable without a network or a real disk.
package monitor

import (
	"context"

	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"

	"finance-os/ops-alerts/internal/alerts"
)

// DiskUsage is one filesystem's capacity; the KiB values are nil when unknown.
type DiskUsage struct {
	FreePercent float64
	AvailableKb *float64
	TotalKb     *float64
}

// Deps are the monitor's side effects.
type Deps struct {
	Client   *http.Client
	Now      func() time.Time
	ReadFile func(path string) ([]byte, error)
	Disk     func(path string) DiskUsage
	Logger   *slog.Logger
	// Alive records loop progress for the container healthcheck (CheckAlive). Optional.
	Alive func(now time.Time)
}

// Monitor owns the alert state between iterations. It is not safe for concurrent use:
// Run drives it from a single goroutine.
type Monitor struct {
	config         alerts.Config
	deps           Deps
	active         map[string]bool
	fiveXxEvents   []int64
	healthFailures map[string]int
	// heartbeatDenied avoids repeating the permission log on every poll.
	heartbeatDenied bool
}

// New returns a monitor with every alert resolved.
func New(config alerts.Config, deps Deps) *Monitor {
	return &Monitor{
		config:         config,
		deps:           deps,
		active:         map[string]bool{},
		healthFailures: map[string]int{},
	}
}

// Run polls until ctx is cancelled. When alerting is disabled it idles, so the
// container stays up and can be enabled by configuration alone.
func (m *Monitor) Run(ctx context.Context) error {
	if !m.config.Enabled {
		m.deps.Logger.Info("ops alerting disabled; monitor is idling")
		// Still alive for the healthcheck: one mark per idle minute.
		for {
			m.markAlive()
			select {
			case <-ctx.Done():
				return nil
			case <-time.After(time.Minute):
			}
		}
	}
	m.deps.Logger.Info("ops alert monitor started",
		"fiveXxThreshold", m.config.FiveXxThreshold,
		"fiveXxWindowMs", m.config.FiveXxWindowMs,
		"healthFailureThreshold", m.config.HealthFailureThreshold,
		"diskFreePercentThreshold", m.config.DiskFreePercentThreshold,
		"workerHeartbeatFile", m.config.WorkerHeartbeatFile,
		"workerStaleAfterMs", m.config.WorkerStaleAfterMs,
		"backupStatusMonitored", m.config.BackupStatusFile != "",
	)
	for {
		m.RunOnce(ctx)
		m.markAlive()
		select {
		case <-ctx.Done():
			return nil
		case <-time.After(m.config.PollInterval):
		}
	}
}

func (m *Monitor) markAlive() {
	if m.deps.Alive != nil {
		m.deps.Alive(m.now())
	}
}

func (m *Monitor) now() time.Time {
	if m.deps.Now != nil {
		return m.deps.Now()
	}
	return time.Now()
}

// CheckAlive is the container healthcheck: the last loop mark at `path` must be younger
// than maxAge. A stalled loop, a missing mark or garbage fails it.
func CheckAlive(readFile func(string) ([]byte, error), now time.Time, path string, maxAge time.Duration) error {
	raw, err := readFile(path)
	if err != nil {
		return fmt.Errorf("no alive mark at %s: %w", path, err)
	}
	marked, err := strconv.ParseInt(strings.TrimSpace(string(raw)), 10, 64)
	if err != nil {
		return fmt.Errorf("invalid alive mark at %s", path)
	}
	if age := now.Sub(time.UnixMilli(marked)); age > maxAge {
		return fmt.Errorf("last loop %s ago (limit %s)", age.Round(time.Second), maxAge)
	}
	return nil
}

// RunOnce evaluates every alert family once, in the Node monitor's order.
func (m *Monitor) RunOnce(ctx context.Context) {
	now := m.deps.Now()
	m.checkFiveXxBurst(ctx, now)
	m.checkHealthchecks(ctx, now)
	m.checkWorkerHeartbeat(ctx, now)
	m.checkDisk(ctx, now)
	m.checkBackups(ctx, now)
}

func (m *Monitor) fetchStatus(ctx context.Context, url string) alerts.ProbeResult {
	result := alerts.ProbeResult{URL: url}
	ctx, cancel := context.WithTimeout(ctx, m.config.HTTPTimeout)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err == nil {
		request.Header.Set("Accept", "application/json")
		var response *http.Response
		if response, err = m.deps.Client.Do(request); err == nil {
			response.Body.Close()
			code := response.StatusCode
			result.StatusCode = &code
			result.OK = code >= 200 && code <= 299
			return result
		}
	}
	message := err.Error()
	result.Error = &message
	return result
}

func (m *Monitor) transition(ctx context.Context, key, family, severity string, active bool, summary string, details []alerts.Detail, now time.Time) {
	if m.active[key] == active {
		return
	}
	m.active[key] = active
	status := "resolved"
	if active {
		status = "triggered"
	}
	payload := alerts.BuildAlertPayload(status, family, severity, summary, now.UTC().Format("2006-01-02T15:04:05.000Z07:00"), details)

	if err := m.deliver(ctx, payload); err != nil {
		m.deps.Logger.Error("alert delivery failed", "family", family, "key", key, "error", err.Error())
		return
	}
	level := slog.LevelInfo
	if active {
		level = slog.LevelWarn
	}
	m.deps.Logger.Log(ctx, level, "alert "+status, "family", family, "key", key, "summary", summary, "details", detailMap(details))
}

func (m *Monitor) deliver(ctx context.Context, payload alerts.Payload) error {
	if !m.config.Enabled {
		m.deps.Logger.Info("alert webhook skipped because alerting is disabled", "payload", payload)
		return nil
	}
	return alerts.PostWebhook(ctx, m.deps.Client, m.config.WebhookURL, m.config.WebhookHeaders, payload, m.config.HTTPTimeout)
}

func detailMap(details []alerts.Detail) map[string]any {
	out := make(map[string]any, len(details))
	for _, detail := range details {
		out[detail.Name] = detail.Value
	}
	return out
}

// optional turns a nil pointer into an untyped nil so the formatter skips the field.
func optional[T any](value *T) any {
	if value == nil {
		return nil
	}
	return *value
}

func (m *Monitor) checkFiveXxBurst(ctx context.Context, now time.Time) {
	probes := make([]alerts.ProbeResult, 0, len(m.config.FiveXxProbeURLs))
	nowMs := now.UnixMilli()
	for _, url := range m.config.FiveXxProbeURLs {
		result := m.fetchStatus(ctx, url)
		probes = append(probes, result)
		status := 0
		if result.StatusCode != nil {
			status = *result.StatusCode
		}
		m.fiveXxEvents = alerts.Register5xxEvent(m.fiveXxEvents, nowMs, m.config.FiveXxWindowMs, status)
	}
	active := alerts.Is5xxBurstActive(m.fiveXxEvents, nowMs, m.config.FiveXxWindowMs, m.config.FiveXxThreshold)
	summary := "Burst 5xx resolu sur les endpoints surveilles"
	if active {
		summary = fmt.Sprintf("%d reponses 5xx observees sur %d min", len(m.fiveXxEvents), int(math.Round(m.config.FiveXxWindowMs/60_000)))
	}
	m.transition(ctx, "family:5xx", "5xx_burst", "warning", active, summary, []alerts.Detail{
		{Name: "threshold", Value: m.config.FiveXxThreshold},
		{Name: "windowMs", Value: m.config.FiveXxWindowMs},
		{Name: "eventsInWindow", Value: len(m.fiveXxEvents)},
		{Name: "probes", Value: probes},
	}, now)
}

func (m *Monitor) checkHealthchecks(ctx context.Context, now time.Time) {
	for _, url := range m.config.HealthProbeURLs {
		result := m.fetchStatus(ctx, url)
		count := alerts.NextConsecutiveFailures(m.healthFailures[url], result.OK)
		m.healthFailures[url] = count
		active := alerts.IsHealthcheckAlertActive(count, m.config.HealthFailureThreshold)
		summary := "Healthcheck revenu a la normale sur " + url
		if active {
			summary = "Healthcheck en echec sur " + url
		}
		m.transition(ctx, "health:"+url, "healthcheck_failure", "critical", active, summary, []alerts.Detail{
			{Name: "url", Value: url},
			{Name: "consecutiveFailures", Value: count},
			{Name: "threshold", Value: m.config.HealthFailureThreshold},
			{Name: "statusCode", Value: optional(result.StatusCode)},
			{Name: "error", Value: optional(result.Error)},
		}, now)
	}
}

func (m *Monitor) checkWorkerHeartbeat(ctx context.Context, now time.Time) {
	heartbeat := math.NaN()
	raw, err := m.deps.ReadFile(m.config.WorkerHeartbeatFile)
	switch {
	case err == nil:
		heartbeat = alerts.JSNumber(string(raw))
		m.heartbeatDenied = false
	case errors.Is(err, fs.ErrPermission) && !m.heartbeatDenied:
		// A deployment fault, not a stalled worker: the file must stay 0644 in a 0755 directory
		// (apps/worker/src/heartbeat-file.ts). The alert below still fires, as in Node.
		m.heartbeatDenied = true
		m.deps.Logger.Error("worker heartbeat file is not readable by the ops-alerts user",
			"heartbeatFile", m.config.WorkerHeartbeatFile, "reason", "permission_denied")
	}
	outcome := alerts.EvaluateWorkerHeartbeat(float64(now.UnixMilli()), heartbeat, m.config.WorkerStaleAfterMs)
	summary := "Heartbeat worker revenu a la normale"
	if outcome.Active {
		summary = "Heartbeat worker stale ou introuvable"
	}
	m.transition(ctx, "family:worker", "worker_stalled", "critical", outcome.Active, summary, []alerts.Detail{
		{Name: "heartbeatFile", Value: m.config.WorkerHeartbeatFile},
		{Name: "staleAfterMs", Value: m.config.WorkerStaleAfterMs},
		{Name: "ageMs", Value: optional(outcome.AgeMs)},
		{Name: "reason", Value: outcome.Reason},
	}, now)
}

func (m *Monitor) checkDisk(ctx context.Context, now time.Time) {
	for _, path := range m.config.DiskPaths {
		usage := m.deps.Disk(path)
		outcome := alerts.EvaluateDiskFreePercent(usage.FreePercent, m.config.DiskFreePercentThreshold)
		summary := "Espace disque revenu a la normale sur " + path
		if outcome.Active {
			summary = "Espace disque faible sur " + path
		}
		m.transition(ctx, "disk:"+path, "disk_low", "critical", outcome.Active, summary, []alerts.Detail{
			{Name: "path", Value: path},
			{Name: "freePercent", Value: usage.FreePercent},
			{Name: "freePercentFormatted", Value: alerts.FormatPercent(usage.FreePercent)},
			{Name: "thresholdPercent", Value: m.config.DiskFreePercentThreshold},
			{Name: "availableKb", Value: optional(usage.AvailableKb)},
			{Name: "totalKb", Value: optional(usage.TotalKb)},
			{Name: "reason", Value: outcome.Reason},
		}, now)
	}
}

func (m *Monitor) checkBackups(ctx context.Context, now time.Time) {
	if m.config.BackupStatusFile == "" {
		return
	}
	var status map[string]any
	if raw, err := m.deps.ReadFile(m.config.BackupStatusFile); err == nil {
		status = alerts.ParseBackupStatus(string(raw))
	}
	outcome := alerts.EvaluateBackupStatus(float64(now.UnixMilli()), status, m.config.BackupMaxAgeMs, m.config.RestoreVerifyMaxAgeMs)
	summary := "Sauvegarde et verification de restauration revenues a la normale"
	if outcome.Active {
		summary = "Sauvegarde ou verification de restauration absente, ancienne ou en echec"
	}
	m.transition(ctx, "family:backup", "backup_stale", "critical", outcome.Active, summary, []alerts.Detail{
		{Name: "reason", Value: outcome.Reason},
		{Name: "backupAgeMs", Value: optional(outcome.BackupAgeMs)},
		{Name: "verifyAgeMs", Value: optional(outcome.VerifyAgeMs)},
		{Name: "verifyPassed", Value: optional(outcome.VerifyPassed)},
	}, now)
}

// NewLogger writes JSON lines like the Node monitor: service, lowercase level, ts in
// ISO 8601 UTC, msg, attributes; errors go to stderr, everything else to stdout.
func NewLogger(stdout, stderr interface{ Write([]byte) (int, error) }) *slog.Logger {
	options := &slog.HandlerOptions{ReplaceAttr: func(groups []string, attr slog.Attr) slog.Attr {
		if len(groups) > 0 {
			return attr
		}
		switch attr.Key {
		case slog.TimeKey:
			return slog.String("ts", attr.Value.Time().UTC().Format("2006-01-02T15:04:05.000Z07:00"))
		case slog.LevelKey:
			return slog.String("level", strings.ToLower(attr.Value.String()))
		}
		return attr
	}}
	return slog.New(splitHandler{
		out: slog.NewJSONHandler(stdout, options),
		err: slog.NewJSONHandler(stderr, options),
	}).With("service", "ops-alerts")
}

type splitHandler struct{ out, err slog.Handler }

func (h splitHandler) pick(level slog.Level) slog.Handler {
	if level >= slog.LevelError {
		return h.err
	}
	return h.out
}

func (h splitHandler) Enabled(ctx context.Context, level slog.Level) bool {
	return h.pick(level).Enabled(ctx, level)
}

func (h splitHandler) Handle(ctx context.Context, record slog.Record) error {
	return h.pick(record.Level).Handle(ctx, record)
}

func (h splitHandler) WithAttrs(attrs []slog.Attr) slog.Handler {
	return splitHandler{out: h.out.WithAttrs(attrs), err: h.err.WithAttrs(attrs)}
}

func (h splitHandler) WithGroup(name string) slog.Handler {
	return splitHandler{out: h.out.WithGroup(name), err: h.err.WithGroup(name)}
}
