// Package runner schedules provider runs (once or as a daemon), records their
// reports, and serves the internal /healthz and /readyz probes.
package runner

import (
	"context"
	crand "crypto/rand"
	"encoding/json"
	"errors"
	"log/slog"
	"math/rand/v2"
	"net/http"
	"sync"
	"time"

	"finance-os/collector/internal/collect"
	"finance-os/collector/internal/config"
	"finance-os/collector/internal/fetch"
	"finance-os/collector/internal/ingest"
)

// Provider is one collector (chesscom, riot, ddragon).
type Provider interface {
	Name() string
	Run(ctx context.Context, report *collect.Report) error
}

// Entry is a provider slot: ready ones carry a Provider, others say why they idle.
type Entry struct {
	Name     string
	State    config.ProviderState
	Reason   string
	Interval time.Duration
	Provider Provider
}

// LastRunScope is the ingest_cursor scope_key holding each provider's last report.
const LastRunScope = "run:last"

// retryAfterFailure bounds the wait after a failed run (database or network outage).
const retryAfterFailure = 15 * time.Minute

type Runner struct {
	Entries       []Entry
	Store         ingest.Store // nil when no database is configured
	Logger        *slog.Logger
	Now           func() time.Time
	StartupJitter time.Duration
	// Sleep waits in the serve loop; nil uses fetch.SleepContext.
	Sleep func(ctx context.Context, d time.Duration) error

	mu      sync.Mutex
	last    map[string]collect.Report
	running map[string]bool
}

// ErrUnknownProvider is returned by RunOnce for an unknown --provider value.
var ErrUnknownProvider = errors.New("unknown provider")

// RunOnce runs the ready providers (or only the named one) concurrently: providers
// talk to different hosts, and each provider stays serial internally. It returns
// an error when a selected provider run failed.
func (r *Runner) RunOnce(ctx context.Context, only string) ([]collect.Report, error) {
	var selected []Entry
	for _, e := range r.Entries {
		if only == "" || e.Name == only {
			selected = append(selected, e)
		}
	}
	if only != "" && len(selected) == 0 {
		return nil, ErrUnknownProvider
	}
	reports := make([]collect.Report, len(selected))
	var wg sync.WaitGroup
	for i, e := range selected {
		if e.Provider == nil {
			r.logIdle(ctx, e)
			reports[i] = collect.Report{Provider: e.Name, Status: "skipped", Detail: e.Reason}
			continue
		}
		wg.Go(func() { reports[i] = r.runProvider(ctx, e) })
	}
	wg.Wait()
	for _, rep := range reports {
		if rep.Status == "failed" {
			return reports, errors.New("a provider run failed")
		}
	}
	return reports, nil
}

// Serve runs every ready provider on its cadence until ctx is done.
func (r *Runner) Serve(ctx context.Context) {
	var wg sync.WaitGroup
	for _, e := range r.Entries {
		if e.Provider == nil {
			r.logIdle(ctx, e)
			continue
		}
		wg.Go(func() { r.loop(ctx, e) })
	}
	wg.Wait()
}

func (r *Runner) loop(ctx context.Context, e Entry) {
	delay := r.initialDelay(ctx, e)
	for {
		r.Logger.InfoContext(ctx, "collector run scheduled", "provider", e.Name, "inMs", delay.Milliseconds())
		if err := r.sleep(ctx, delay); err != nil {
			return
		}
		rep := r.runProvider(ctx, e)
		if ctx.Err() != nil {
			return
		}
		delay = jitter(e.Interval)
		if rep.Status == "failed" {
			delay = min(delay, retryAfterFailure)
		}
	}
}

// initialDelay resumes the cadence across restarts: a provider that ran recently
// waits for the rest of its interval instead of running at every boot.
func (r *Runner) initialDelay(ctx context.Context, e Entry) time.Duration {
	startup := time.Duration(0)
	if r.StartupJitter > 0 {
		startup = time.Duration(rand.Int64N(int64(r.StartupJitter)))
	}
	if r.Store == nil {
		return startup
	}
	var last collect.Report
	found, err := r.Store.Cursor(ctx, e.Name, LastRunScope, &last)
	if err != nil || !found || last.Status == "failed" {
		return startup
	}
	return max(last.FinishedAt.Add(e.Interval).Sub(r.Now()), 0) + startup
}

func (r *Runner) runProvider(ctx context.Context, e Entry) collect.Report {
	rep := collect.Report{RunID: crand.Text()[:16], Provider: e.Name, StartedAt: r.Now().UTC()}
	if !r.begin(e.Name) {
		rep.Status, rep.Detail = "skipped", "a run is already in progress"
		return rep
	}
	defer r.end(e.Name)
	log := r.Logger.With("provider", e.Name, "runId", rep.RunID)
	log.InfoContext(ctx, "collector run started")
	err := e.Provider.Run(ctx, &rep)
	rep.FinishedAt = r.Now().UTC()
	switch code := collect.Code(err); {
	case err == nil && len(rep.Errors) == 0:
		rep.Status = "ok"
	case err == nil, code == collect.CodeBudget:
		rep.Status = "partial"
	default:
		rep.Status = "failed"
		rep.Detail = "stopped: " + code
		if rep.Errors == nil {
			rep.Errors = map[string]int{}
		}
		if _, counted := rep.Errors[code]; !counted {
			rep.Errors[code]++
		}
	}
	level := slog.LevelInfo
	if rep.Status != "ok" {
		level = slog.LevelWarn
	}
	log.LogAttrs(ctx, level, "collector run finished",
		slog.String("status", rep.Status),
		slog.Int64("durationMs", rep.FinishedAt.Sub(rep.StartedAt).Milliseconds()),
		slog.Int("targets", rep.Targets), slog.Int("requests", rep.Requests),
		slog.Int("inserted", rep.Inserted), slog.Int("unchanged", rep.Unchanged),
		slog.Int("notModified", rep.NotModified), slog.Int("fresh", rep.Fresh),
		slog.Bool("budgetExhausted", rep.BudgetExhausted), slog.Any("errors", rep.Errors),
		slog.String("keyType", rep.KeyType))
	r.mu.Lock()
	if r.last == nil {
		r.last = map[string]collect.Report{}
	}
	r.last[e.Name] = rep
	r.mu.Unlock()
	if r.Store != nil {
		// Recorded even when the run was cancelled by shutdown.
		wctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
		defer cancel()
		if err := r.Store.PutCursor(wctx, e.Name, LastRunScope, rep); err != nil {
			log.WarnContext(ctx, "collector run report not stored", "code", collect.CodeStore)
		}
	}
	return rep
}

func (r *Runner) begin(name string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.running == nil {
		r.running = map[string]bool{}
	}
	if r.running[name] {
		return false
	}
	r.running[name] = true
	return true
}

func (r *Runner) end(name string) {
	r.mu.Lock()
	delete(r.running, name)
	r.mu.Unlock()
}

func (r *Runner) logIdle(ctx context.Context, e Entry) {
	r.Logger.InfoContext(ctx, "collector provider idle", "provider", e.Name, "state", string(e.State), "reason", e.Reason)
}

func (r *Runner) sleep(ctx context.Context, d time.Duration) error {
	if r.Sleep != nil {
		return r.Sleep(ctx, d)
	}
	return fetch.SleepContext(ctx, d)
}

// jitter spreads runs by ±10% so that restarts and several providers do not align.
func jitter(d time.Duration) time.Duration {
	spread := int64(d) / 10
	if spread <= 0 {
		return d
	}
	return d - time.Duration(spread) + time.Duration(rand.Int64N(2*spread+1))
}

type providerStatus struct {
	Name    string          `json:"name"`
	State   string          `json:"state"`
	Reason  string          `json:"reason,omitempty"`
	Running bool            `json:"running"`
	LastRun *collect.Report `json:"lastRun,omitempty"`
}

// Handler serves /healthz (process alive) and /readyz (database reachable when one
// is configured; an idle collector without database is ready). Internal port only.
func (r *Runner) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{"status": "ok"})
	})
	mux.HandleFunc("GET /readyz", func(w http.ResponseWriter, req *http.Request) {
		status, code := "ready", http.StatusOK
		if r.Store != nil {
			ctx, cancel := context.WithTimeout(req.Context(), 2*time.Second)
			defer cancel()
			if err := r.Store.Ping(ctx); err != nil {
				status, code = "database_unavailable", http.StatusServiceUnavailable
			}
		}
		writeJSON(w, code, map[string]any{"status": status, "providers": r.statuses()})
	})
	return mux
}

func (r *Runner) statuses() []providerStatus {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := make([]providerStatus, 0, len(r.Entries))
	for _, e := range r.Entries {
		s := providerStatus{Name: e.Name, State: string(e.State), Reason: e.Reason, Running: r.running[e.Name]}
		if rep, ok := r.last[e.Name]; ok {
			s.LastRun = &rep
		}
		out = append(out, s)
	}
	return out
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}
