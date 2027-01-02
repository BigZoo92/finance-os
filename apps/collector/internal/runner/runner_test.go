package runner

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"finance-os/collector/internal/collect"
	"finance-os/collector/internal/config"
	"finance-os/collector/internal/fetch"
	"finance-os/collector/internal/ingest"
)

type fakeProvider struct {
	name string
	mu   sync.Mutex
	runs []time.Time
	err  error
}

func (f *fakeProvider) Name() string { return f.name }

func (f *fakeProvider) Run(_ context.Context, rep *collect.Report) error {
	f.mu.Lock()
	f.runs = append(f.runs, time.Now())
	f.mu.Unlock()
	rep.Inserted = 2
	return f.err
}

func (f *fakeProvider) snapshot() []time.Time {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]time.Time(nil), f.runs...)
}

func (f *fakeProvider) count() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.runs)
}

type pingStore struct {
	*ingest.MemoryStore
	err error
}

func (p pingStore) Ping(context.Context) error { return p.err }

func newRunner(store ingest.Store, logs io.Writer, entries ...Entry) *Runner {
	return &Runner{Entries: entries, Store: store, Logger: slog.New(slog.NewJSONHandler(logs, nil)), Now: time.Now}
}

func TestRunOnceRecordsReportsAndSkipsIdleProviders(t *testing.T) {
	store := ingest.NewMemoryStore()
	var logs bytes.Buffer
	p := &fakeProvider{name: "chesscom"}
	r := newRunner(store, &logs,
		Entry{Name: "chesscom", State: config.StateReady, Interval: time.Hour, Provider: p},
		Entry{Name: "riot", State: config.StateUnconfigured, Reason: "RIOT_API_KEY is not set"},
	)
	reports, err := r.RunOnce(context.Background(), "")
	if err != nil {
		t.Fatal(err)
	}
	if reports[0].Status != "ok" || reports[1].Status != "skipped" || p.count() != 1 {
		t.Fatalf("reports %+v", reports)
	}
	var stored collect.Report
	if found, _ := store.Cursor(context.Background(), "chesscom", LastRunScope, &stored); !found || stored.Inserted != 2 || stored.RunID == "" {
		t.Fatalf("run:last cursor: %+v", stored)
	}
	for _, want := range []string{`"msg":"collector run finished"`, `"msg":"collector provider idle"`, `"reason":"RIOT_API_KEY is not set"`} {
		if !strings.Contains(logs.String(), want) {
			t.Errorf("logs lack %s", want)
		}
	}
}

func TestRunOnceStatuses(t *testing.T) {
	cases := []struct {
		err    error
		status string
		fails  bool
	}{
		{fetch.ErrBudgetExhausted, "partial", false},
		{fetch.ErrUnauthorized, "failed", true},
		{errors.Join(collect.ErrStore, errors.New("conn refused")), "failed", true},
	}
	for _, tc := range cases {
		r := newRunner(nil, io.Discard, Entry{Name: "riot", State: config.StateReady, Provider: &fakeProvider{name: "riot", err: tc.err}})
		reports, err := r.RunOnce(context.Background(), "riot")
		if reports[0].Status != tc.status || (err != nil) != tc.fails {
			t.Errorf("%v: status %s err %v", tc.err, reports[0].Status, err)
		}
	}
	if _, err := newRunner(nil, io.Discard).RunOnce(context.Background(), "lichess"); !errors.Is(err, ErrUnknownProvider) {
		t.Fatalf("want ErrUnknownProvider, got %v", err)
	}
}

func TestServeResumesCadenceAcrossRestarts(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		store := ingest.NewMemoryStore()
		_ = store.PutCursor(t.Context(), "chesscom", LastRunScope, collect.Report{Status: "ok", FinishedAt: time.Now().Add(-time.Hour)})
		p := &fakeProvider{name: "chesscom"}
		r := newRunner(store, io.Discard, Entry{Name: "chesscom", State: config.StateReady, Interval: 24 * time.Hour, Provider: p})
		ctx, cancel := context.WithCancel(t.Context())
		start := time.Now()
		done := make(chan struct{})
		go func() { r.Serve(ctx); close(done) }()

		time.Sleep(23*time.Hour - time.Second)
		synctest.Wait()
		if p.count() != 0 {
			t.Fatal("ran before the interval since the last run elapsed")
		}
		time.Sleep(2 * time.Second)
		synctest.Wait()
		if runs := p.snapshot(); len(runs) != 1 || runs[0].Sub(start) != 23*time.Hour {
			t.Fatalf("first run at %v", runs)
		}
		time.Sleep(27 * time.Hour) // next run within 24h ± 10%
		synctest.Wait()
		if p.count() != 2 {
			t.Fatalf("second run missing: %d", p.count())
		}
		runs := p.snapshot()
		if gap := runs[1].Sub(runs[0]); gap < 21*time.Hour+36*time.Minute || gap > 26*time.Hour+24*time.Minute {
			t.Fatalf("gap %v outside jitter bounds", gap)
		}
		cancel()
		<-done
	})
}

func TestFailedRunRetriesSooner(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		p := &fakeProvider{name: "riot", err: errors.Join(collect.ErrStore, errors.New("down"))}
		r := newRunner(nil, io.Discard, Entry{Name: "riot", State: config.StateReady, Interval: 6 * time.Hour, Provider: p})
		ctx, cancel := context.WithCancel(t.Context())
		go r.Serve(ctx)
		time.Sleep(retryAfterFailure + time.Second)
		synctest.Wait()
		if p.count() != 2 {
			t.Fatalf("want a retry after %v, runs %d", retryAfterFailure, p.count())
		}
		cancel()
	})
}

func TestProbes(t *testing.T) {
	cases := []struct {
		name  string
		store ingest.Store
		code  int
	}{
		{"idle without database is ready", nil, 200},
		{"database reachable", pingStore{MemoryStore: ingest.NewMemoryStore()}, 200},
		{"database down", pingStore{MemoryStore: ingest.NewMemoryStore(), err: errors.New("postgres://u:pw@db refused")}, 503},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			r := newRunner(tc.store, io.Discard, Entry{Name: "riot", State: config.StateDisabled, Reason: "COLLECTOR_ENABLED is false"})
			srv := httptest.NewServer(r.Handler())
			defer srv.Close()
			resp, err := http.Get(srv.URL + "/healthz")
			if err != nil || resp.StatusCode != 200 {
				t.Fatalf("healthz %v %v", resp, err)
			}
			resp.Body.Close()
			resp, err = http.Get(srv.URL + "/readyz")
			if err != nil {
				t.Fatal(err)
			}
			defer resp.Body.Close()
			body, _ := io.ReadAll(resp.Body)
			if resp.StatusCode != tc.code || resp.Header.Get("Cache-Control") != "no-store" {
				t.Fatalf("readyz %d %s", resp.StatusCode, body)
			}
			var parsed struct {
				Providers []providerStatus `json:"providers"`
			}
			if err := json.Unmarshal(body, &parsed); err != nil || parsed.Providers[0].State != "disabled" {
				t.Fatalf("body %s", body)
			}
			if strings.Contains(string(body), "pw@db") {
				t.Fatal("readyz leaked the error text")
			}
		})
	}
}
