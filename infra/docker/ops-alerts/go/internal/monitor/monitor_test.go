package monitor

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"finance-os/ops-alerts/internal/alerts"
)

type webhook struct {
	mu     sync.Mutex
	titles []string
	status int
}

func (w *webhook) ServeHTTP(rw http.ResponseWriter, r *http.Request) {
	var payload alerts.Payload
	_ = json.NewDecoder(r.Body).Decode(&payload)
	w.mu.Lock()
	defer w.mu.Unlock()
	w.titles = append(w.titles, payload.Embeds[0].Title)
	if w.status != 0 {
		rw.WriteHeader(w.status)
	}
}

func (w *webhook) received() []string {
	w.mu.Lock()
	defer w.mu.Unlock()
	return append([]string(nil), w.titles...)
}

type fixture struct {
	monitor *Monitor
	hook    *webhook
	logs    *bytes.Buffer
	errs    *bytes.Buffer
	now     time.Time
}

func newFixture(t *testing.T, mutate func(*alerts.Config)) *fixture {
	t.Helper()
	hook := &webhook{}
	server := httptest.NewServer(hook)
	t.Cleanup(server.Close)
	config := alerts.Config{
		Enabled:                  true,
		PollInterval:             time.Hour,
		WebhookURL:               server.URL,
		WebhookHeaders:           map[string]string{},
		HTTPTimeout:              2 * time.Second,
		FiveXxWindowMs:           300_000,
		FiveXxThreshold:          3,
		HealthFailureThreshold:   2,
		DiskFreePercentThreshold: 10,
		WorkerHeartbeatFile:      "/heartbeat",
		WorkerStaleAfterMs:       120_000,
	}
	if mutate != nil {
		mutate(&config)
	}
	f := &fixture{hook: hook, logs: &bytes.Buffer{}, errs: &bytes.Buffer{}, now: time.Date(2026, 12, 7, 12, 0, 0, 0, time.UTC)}
	f.monitor = New(config, Deps{
		Client: server.Client(),
		Now:    func() time.Time { return f.now },
		ReadFile: func(path string) ([]byte, error) {
			if path == "/heartbeat" {
				return []byte(itoa(f.now.UnixMilli() - 1_000)), nil
			}
			return nil, os.ErrNotExist
		},
		Disk:   func(string) DiskUsage { return DiskUsage{FreePercent: 50} },
		Logger: NewLogger(f.logs, f.errs),
	})
	return f
}

func itoa(v int64) string {
	encoded, _ := json.Marshal(v)
	return string(encoded)
}

func statusServer(t *testing.T, codes ...int) string {
	t.Helper()
	var mu sync.Mutex
	call := 0
	server := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, _ *http.Request) {
		mu.Lock()
		code := codes[min(call, len(codes)-1)]
		call++
		mu.Unlock()
		rw.WriteHeader(code)
	}))
	t.Cleanup(server.Close)
	return server.URL
}

func TestHealthcheckTriggersAtThresholdAndResolvesOnce(t *testing.T) {
	url := statusServer(t, 503, 503, 503, 200, 200)
	f := newFixture(t, func(c *alerts.Config) { c.HealthProbeURLs = []string{url} })
	ctx := context.Background()

	for range 5 {
		f.monitor.RunOnce(ctx)
	}

	got := f.hook.received()
	want := []string{"🚨 [TRIGGERED] healthcheck_failure", "✅ [RESOLVED] healthcheck_failure"}
	if strings.Join(got, "|") != strings.Join(want, "|") {
		t.Fatalf("webhook titles = %q, want %q", got, want)
	}
}

func TestFiveXxBurstCountsOnlyServerErrorsInsideTheWindow(t *testing.T) {
	url := statusServer(t, 500, 404, 502, 503)
	f := newFixture(t, func(c *alerts.Config) { c.FiveXxProbeURLs = []string{url} })
	ctx := context.Background()

	for range 3 {
		f.monitor.RunOnce(ctx)
		f.now = f.now.Add(time.Minute)
	}
	if len(f.hook.received()) != 0 {
		t.Fatalf("burst triggered with only two 5xx: %q", f.hook.received())
	}
	f.monitor.RunOnce(ctx)
	if got := f.hook.received(); len(got) != 1 || got[0] != "⚠️ [TRIGGERED] 5xx_burst" {
		t.Fatalf("webhook titles = %q", got)
	}
}

func TestMissingHeartbeatLowDiskAndMissingBackupAreCritical(t *testing.T) {
	f := newFixture(t, func(c *alerts.Config) {
		c.WorkerHeartbeatFile = "/missing"
		c.DiskPaths = []string{"/mnt/postgres"}
		c.BackupStatusFile = "/missing-backup.json"
	})
	f.monitor.deps.Disk = func(string) DiskUsage { return DiskUsage{FreePercent: 4.25} }

	f.monitor.RunOnce(context.Background())

	got := strings.Join(f.hook.received(), "|")
	for _, family := range []string{"worker_stalled", "disk_low", "backup_stale"} {
		if !strings.Contains(got, "🚨 [TRIGGERED] "+family) {
			t.Errorf("missing %s alert in %q", family, got)
		}
	}
	if !strings.Contains(f.logs.String(), `"freePercentFormatted":"4.3%"`) {
		t.Errorf("disk details not logged with JavaScript rounding: %s", f.logs.String())
	}
}

func TestDeliveryFailureIsLoggedOnStderrWithoutRetryStorm(t *testing.T) {
	f := newFixture(t, func(c *alerts.Config) { c.WorkerHeartbeatFile = "/missing" })
	f.hook.status = http.StatusBadGateway
	ctx := context.Background()

	f.monitor.RunOnce(ctx)
	f.monitor.RunOnce(ctx)

	if n := len(f.hook.received()); n != 1 {
		t.Fatalf("webhook called %d times, want 1 (state changes once)", n)
	}
	if !strings.Contains(f.errs.String(), `"msg":"alert delivery failed"`) ||
		!strings.Contains(f.errs.String(), "webhook returned 502") {
		t.Fatalf("stderr = %s", f.errs.String())
	}
	if strings.Contains(f.logs.String(), "delivery failed") {
		t.Fatal("error line leaked to stdout")
	}
}

func TestLogLinesMatchTheNodeShape(t *testing.T) {
	var out bytes.Buffer
	NewLogger(&out, io.Discard).Info("ops alert monitor started", "fiveXxThreshold", 3.0)
	var line map[string]any
	if err := json.Unmarshal(out.Bytes(), &line); err != nil {
		t.Fatal(err)
	}
	if line["service"] != "ops-alerts" || line["level"] != "info" || line["msg"] != "ops alert monitor started" {
		t.Fatalf("log line = %s", out.String())
	}
	if _, err := time.Parse("2006-01-02T15:04:05.000Z07:00", line["ts"].(string)); err != nil {
		t.Fatalf("ts %v: %v", line["ts"], err)
	}
}

// The loop runs one iteration per poll interval and returns promptly on cancellation;
// synctest's virtual clock makes this deterministic without real sleeps.
func TestRunPollsOnTheIntervalAndStopsOnCancel(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		iterations := 0
		config := alerts.Config{Enabled: true, PollInterval: 30 * time.Second, FiveXxThreshold: 3, HealthFailureThreshold: 2, WorkerHeartbeatFile: "/hb", WorkerStaleAfterMs: 1e12}
		m := New(config, Deps{
			Now: time.Now,
			ReadFile: func(string) ([]byte, error) {
				iterations++
				return []byte("0"), nil
			},
			Disk:   func(string) DiskUsage { return DiskUsage{FreePercent: 50} },
			Logger: NewLogger(io.Discard, io.Discard),
		})
		ctx, cancel := context.WithCancel(context.Background())
		done := make(chan error)
		go func() { done <- m.Run(ctx) }()

		time.Sleep(95 * time.Second)
		synctest.Wait()
		if iterations != 4 {
			t.Fatalf("iterations after 95s = %d, want 4 (t=0,30,60,90)", iterations)
		}
		cancel()
		if err := <-done; err != nil {
			t.Fatalf("Run returned %v", err)
		}
	})
}

func TestDisabledMonitorIdlesUntilCancelled(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var out bytes.Buffer
		m := New(alerts.Config{}, Deps{Logger: NewLogger(&out, io.Discard)})
		ctx, cancel := context.WithCancel(context.Background())
		done := make(chan error)
		go func() { done <- m.Run(ctx) }()
		time.Sleep(time.Hour)
		synctest.Wait()
		cancel()
		if err := <-done; err != nil || !strings.Contains(out.String(), "monitor is idling") {
			t.Fatalf("err=%v logs=%s", err, out.String())
		}
	})
}

// A webhook URL carries its token in the path (Discord): a transport error must never
// put that URL in the logs.
func TestDeliveryErrorNeverLogsTheWebhookURL(t *testing.T) {
	f := newFixture(t, func(c *alerts.Config) {
		c.WorkerHeartbeatFile = "/missing"
		c.WebhookURL = "http://127.0.0.1:9/api/webhooks/123/s3cr3t-token"
	})
	f.monitor.RunOnce(context.Background())
	logs := f.logs.String() + f.errs.String()
	if !strings.Contains(logs, "alert delivery failed") {
		t.Fatalf("expected a delivery failure, logs: %s", logs)
	}
	if strings.Contains(logs, "s3cr3t-token") || strings.Contains(logs, "/api/webhooks/") {
		t.Fatalf("webhook URL leaked into logs: %s", logs)
	}
}

// The Go image runs as uid 65532 and reads a file the worker owns: a permission error must
// say so once (it is a deployment fault), while the alert itself stays the Node one.
func TestUnreadableHeartbeatIsNamedOnceAndStillAlerts(t *testing.T) {
	f := newFixture(t, nil)
	f.monitor.deps.ReadFile = func(string) ([]byte, error) { return nil, os.ErrPermission }

	f.monitor.RunOnce(context.Background())
	f.monitor.RunOnce(context.Background())

	logs := f.logs.String() + f.errs.String()
	if got := strings.Count(logs, "worker heartbeat file is not readable"); got != 1 {
		t.Fatalf("permission log count = %d, logs: %s", got, logs)
	}
	if !strings.Contains(strings.Join(f.hook.received(), "|"), "[TRIGGERED] worker_stalled") {
		t.Fatalf("worker_stalled not raised: %v", f.hook.received())
	}
}

func TestEveryIterationMarksTheMonitorAlive(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var marks int
		config := alerts.Config{Enabled: true, PollInterval: time.Minute, FiveXxThreshold: 3, HealthFailureThreshold: 2, WorkerHeartbeatFile: "/hb", WorkerStaleAfterMs: 1e12}
		m := New(config, Deps{
			Now:      time.Now,
			ReadFile: func(string) ([]byte, error) { return []byte("0"), nil },
			Disk:     func(string) DiskUsage { return DiskUsage{FreePercent: 50} },
			Logger:   NewLogger(io.Discard, io.Discard),
			Alive:    func(time.Time) { marks++ },
		})
		ctx, cancel := context.WithCancel(context.Background())
		done := make(chan error)
		go func() { done <- m.Run(ctx) }()
		time.Sleep(150 * time.Second) // iterations at 0, 60 s and 120 s
		synctest.Wait()
		cancel()
		<-done
		if marks != 3 {
			t.Fatalf("alive marks = %d, want 3", marks)
		}
	})
}

func TestDisabledMonitorStillMarksItselfAlive(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var marks int
		m := New(alerts.Config{}, Deps{Logger: NewLogger(io.Discard, io.Discard), Alive: func(time.Time) { marks++ }})
		ctx, cancel := context.WithCancel(context.Background())
		done := make(chan error)
		go func() { done <- m.Run(ctx) }()
		time.Sleep(90 * time.Second) // at start, then every minute
		synctest.Wait()
		cancel()
		<-done
		if marks != 2 {
			t.Fatalf("alive marks = %d, want 2", marks)
		}
	})
}

func TestCheckAlive(t *testing.T) {
	now := time.Date(2026, 12, 7, 12, 0, 0, 0, time.UTC)
	read := func(value string, err error) func(string) ([]byte, error) {
		return func(string) ([]byte, error) { return []byte(value), err }
	}
	fresh := itoa(now.Add(-30 * time.Second).UnixMilli())
	stale := itoa(now.Add(-5 * time.Minute).UnixMilli())
	if err := CheckAlive(read(fresh, nil), now, "/tmp/alive", 2*time.Minute); err != nil {
		t.Errorf("fresh: %v", err)
	}
	if err := CheckAlive(read(stale, nil), now, "/tmp/alive", 2*time.Minute); err == nil {
		t.Error("stale mark accepted")
	}
	if err := CheckAlive(read("", os.ErrNotExist), now, "/tmp/alive", 2*time.Minute); err == nil {
		t.Error("missing mark accepted")
	}
	if err := CheckAlive(read("garbage", nil), now, "/tmp/alive", 2*time.Minute); err == nil {
		t.Error("invalid mark accepted")
	}
}
