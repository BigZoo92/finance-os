package main

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"finance-os/collector/internal/config"
)

func env(kv ...string) config.LookupEnv {
	m := map[string]string{}
	for i := 0; i+1 < len(kv); i += 2 {
		m[kv[i]] = kv[i+1]
	}
	return func(k string) (string, bool) { v, ok := m[k]; return v, ok }
}

// syncBuffer is written by the server goroutines and read by the test.
type syncBuffer struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (s *syncBuffer) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.Write(p)
}

func (s *syncBuffer) String() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.String()
}

func TestUsageErrors(t *testing.T) {
	for _, args := range [][]string{nil, {"bogus"}, {"run"}, {"run", "--once", "--nope"}} {
		if code := run(context.Background(), args, env(), io.Discard, io.Discard, nil); code != 2 {
			t.Errorf("%v: exit %d, want 2", args, code)
		}
	}
	if code := run(context.Background(), []string{"run", "--once"}, env("COLLECTOR_ENABLED", "maybe"), io.Discard, io.Discard, nil); code != 1 {
		t.Errorf("invalid config: exit %d, want 1", code)
	}
}

func TestRunOnceUnconfiguredIsIdleAndSucceeds(t *testing.T) {
	var out bytes.Buffer
	code := run(context.Background(), []string{"run", "--once"}, env("RIOT_API_KEY", "RGAPI-must-not-leak"), &out, io.Discard, nil)
	if code != 0 {
		t.Fatalf("exit %d: %s", code, out.String())
	}
	if strings.Count(out.String(), `"msg":"collector provider idle"`) != 3 {
		t.Fatalf("every provider should report idle: %s", out.String())
	}
	if strings.Contains(out.String(), "RGAPI") {
		t.Fatal("key leaked into logs")
	}
	if code := run(context.Background(), []string{"run", "--once", "--provider", "lichess"}, env(), io.Discard, io.Discard, nil); code != 1 {
		t.Fatalf("unknown provider: exit %d", code)
	}
}

func TestServeProbesAndGracefulShutdown(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	addr := make(chan string, 1)
	done := make(chan int, 1)
	logs := &syncBuffer{}
	go func() {
		done <- run(ctx, []string{"serve"}, env("COLLECTOR_HTTP_ADDR", "127.0.0.1:0"), logs, io.Discard, func(a string) { addr <- a })
	}()
	a := <-addr
	for _, path := range []string{"/healthz", "/readyz"} {
		resp, err := http.Get("http://" + a + path)
		if err != nil || resp.StatusCode != 200 {
			t.Fatalf("%s: %v %v", path, resp, err)
		}
		resp.Body.Close()
	}
	_, port, _ := strings.Cut(a, ":")
	if code := healthcheck(context.Background(), env("COLLECTOR_HTTP_ADDR", ":"+port), io.Discard); code != 0 {
		t.Fatalf("healthcheck exit %d", code)
	}
	// A probe client exits after its check: drop its keep-alive connections likewise.
	http.DefaultClient.CloseIdleConnections()
	start := time.Now()
	cancel() // what SIGTERM does through signal.NotifyContext
	select {
	case code := <-done:
		if code != 0 {
			t.Fatalf("shutdown exit %d: %s", code, logs.String())
		}
	case <-time.After(5 * time.Second):
		t.Fatalf("serve did not stop: %s", logs.String())
	}
	if time.Since(start) > 3*time.Second {
		t.Fatalf("shutdown took %v", time.Since(start))
	}
	if !strings.Contains(logs.String(), `"msg":"collector stopped"`) {
		t.Fatalf("logs: %s", logs.String())
	}
}

func TestHealthcheckFailsWhenNothingListens(t *testing.T) {
	if code := healthcheck(context.Background(), env("COLLECTOR_HTTP_ADDR", "127.0.0.1:1"), io.Discard); code != 1 {
		t.Fatalf("exit %d", code)
	}
}

func TestEntriesWireOnlyReadyProviders(t *testing.T) {
	cfg, err := config.Load(env("COLLECTOR_ENABLED", "true", "DATABASE_URL", "postgres://x", "CHESSCOM_CONTACT", "ops@example.invalid"))
	if err != nil {
		t.Fatal(err)
	}
	got := entries(cfg, nil, newLogger(io.Discard, "info"))
	if got[0].Provider == nil || got[1].Provider != nil || got[1].State != config.StateUnconfigured || got[2].Provider == nil {
		t.Fatalf("entries %+v", got)
	}
}
