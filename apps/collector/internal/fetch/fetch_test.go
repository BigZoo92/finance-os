package fetch

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func newClient(t *testing.T, h http.HandlerFunc) (*Client, *[]time.Duration, *bytes.Buffer) {
	t.Helper()
	srv := httptest.NewServer(h)
	t.Cleanup(srv.Close)
	urls[t.Name()] = srv.URL
	var sleeps []time.Duration
	var logs bytes.Buffer
	c := &Client{
		HTTP:       srv.Client(),
		Header:     http.Header{"X-Riot-Token": {"RGAPI-secret-test-key"}},
		Budget:     NewBudget(10),
		MaxBody:    1024,
		MaxRetries: 3,
		Logger:     slog.New(slog.NewJSONHandler(&logs, &slog.HandlerOptions{Level: slog.LevelDebug})),
		Sleep: func(_ context.Context, d time.Duration) error {
			sleeps = append(sleeps, d)
			return nil
		},
	}
	t.Cleanup(func() { c.HTTP.CloseIdleConnections() })
	c.Header.Set("User-Agent", "test")
	return c, &sleeps, &logs
}

func get(c *Client, url string, req Request) (Response, error) {
	req.URL = url
	if req.Scope.Method == "" {
		req.Scope.Method = "test-method"
	}
	return c.Get(context.Background(), req)
}

func TestConditionalRequestReturns304WithoutBody(t *testing.T) {
	var gotINM, gotIMS string
	c, _, _ := newClient(t, func(w http.ResponseWriter, r *http.Request) {
		gotINM, gotIMS = r.Header.Get("If-None-Match"), r.Header.Get("If-Modified-Since")
		w.WriteHeader(http.StatusNotModified)
	})
	resp, err := get(c, serverURL(t, c), Request{ETag: `"abc"`, LastModified: "Mon, 01 Dec 2026 00:00:00 GMT"})
	if err != nil {
		t.Fatal(err)
	}
	if resp.Status != 304 || resp.Body != nil {
		t.Fatalf("got %d %q", resp.Status, resp.Body)
	}
	if gotINM != `"abc"` || gotIMS != "Mon, 01 Dec 2026 00:00:00 GMT" {
		t.Fatalf("conditional headers not sent: %q %q", gotINM, gotIMS)
	}
}

// urls maps a test name to its fake server (tests in this package are not parallel).
var urls = map[string]string{}

func serverURL(t *testing.T, _ *Client) string {
	t.Helper()
	return urls[t.Name()]
}

func TestRetries429HonoringRetryAfterThenSucceeds(t *testing.T) {
	var calls atomic.Int32
	c, sleeps, _ := newClient(t, func(w http.ResponseWriter, r *http.Request) {
		if calls.Add(1) == 1 {
			w.Header().Set("Retry-After", "7")
			w.WriteHeader(http.StatusTooManyRequests)
			return
		}
		w.Header().Set("ETag", `"v2"`)
		w.Header().Set("Cache-Control", "public, max-age=3600")
		_, _ = w.Write([]byte(`{"ok":true}`))
	})
	resp, err := get(c, serverURL(t, c), Request{})
	if err != nil {
		t.Fatal(err)
	}
	if resp.Status != 200 || string(resp.Body) != `{"ok":true}` || resp.ETag != `"v2"` || resp.MaxAge != time.Hour {
		t.Fatalf("unexpected response %+v", resp)
	}
	if resp.Attempts != 2 || len(*sleeps) != 1 || (*sleeps)[0] < 7*time.Second {
		t.Fatalf("expected one wait of at least Retry-After, got %v (attempts %d)", *sleeps, resp.Attempts)
	}
	if c.Budget.Used() != 2 {
		t.Fatalf("retries must count against the budget, used %d", c.Budget.Used())
	}
}

func TestPersistent5xxStopsAfterMaxRetries(t *testing.T) {
	c, sleeps, _ := newClient(t, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusServiceUnavailable)
	})
	_, err := get(c, serverURL(t, c), Request{})
	var se *StatusError
	if !errors.As(err, &se) || se.Status != 503 {
		t.Fatalf("want StatusError 503, got %v", err)
	}
	if len(*sleeps) != 3 {
		t.Fatalf("want 3 backoffs, got %d", len(*sleeps))
	}
	for i, d := range *sleeps {
		if d < 0 || d > time.Duration(1<<i)*time.Second {
			t.Fatalf("backoff %d = %v outside full-jitter bound", i, d)
		}
	}
}

func TestUnauthorizedIsNotRetried(t *testing.T) {
	var calls atomic.Int32
	c, _, _ := newClient(t, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		w.WriteHeader(http.StatusForbidden)
	})
	_, err := get(c, serverURL(t, c), Request{})
	if !errors.Is(err, ErrUnauthorized) || calls.Load() != 1 {
		t.Fatalf("want one call and ErrUnauthorized, got %v after %d calls", err, calls.Load())
	}
}

func TestNotFoundIsAStatusErrorWithoutRetry(t *testing.T) {
	c, sleeps, _ := newClient(t, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNotFound)
	})
	_, err := get(c, serverURL(t, c), Request{})
	var se *StatusError
	if !errors.As(err, &se) || se.Status != 404 || len(*sleeps) != 0 {
		t.Fatalf("got %v, sleeps %v", err, *sleeps)
	}
}

func TestBudgetExhaustionStopsBeforeSending(t *testing.T) {
	var calls atomic.Int32
	c, _, _ := newClient(t, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		_, _ = w.Write([]byte(`{}`))
	})
	c.Budget = NewBudget(2)
	for range 2 {
		if _, err := get(c, serverURL(t, c), Request{}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := get(c, serverURL(t, c), Request{}); !errors.Is(err, ErrBudgetExhausted) {
		t.Fatalf("want ErrBudgetExhausted, got %v", err)
	}
	if calls.Load() != 2 {
		t.Fatalf("budget let %d requests through", calls.Load())
	}
}

func TestBodyLimit(t *testing.T) {
	c, _, _ := newClient(t, func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(strings.Repeat("x", 2048)))
	})
	if _, err := get(c, serverURL(t, c), Request{}); !errors.Is(err, ErrBodyTooLarge) {
		t.Fatalf("want ErrBodyTooLarge, got %v", err)
	}
}

func TestSecretHeaderIsSentButNeverLogged(t *testing.T) {
	var got string
	c, _, logs := newClient(t, func(w http.ResponseWriter, r *http.Request) {
		got = r.Header.Get("X-Riot-Token")
		w.WriteHeader(http.StatusInternalServerError)
	})
	_, _ = get(c, serverURL(t, c)+"?api_key=leaked", Request{})
	if got != "RGAPI-secret-test-key" {
		t.Fatalf("token header not sent")
	}
	if strings.Contains(logs.String(), "RGAPI") || strings.Contains(logs.String(), "leaked") {
		t.Fatalf("secret reached the logs: %s", logs.String())
	}
	if !strings.Contains(logs.String(), `"requestId"`) {
		t.Fatalf("logs lack a request id: %s", logs.String())
	}
}

func TestCancelledContextStopsRetries(t *testing.T) {
	c, _, _ := newClient(t, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
	})
	c.Sleep = nil
	c.BaseDelay = time.Hour
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	_, err := c.Get(ctx, Request{URL: serverURL(t, c), Scope: Scope{Method: "m"}})
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("want deadline exceeded, got %v", err)
	}
}

func TestParseHelpers(t *testing.T) {
	cases := []struct {
		cc   string
		want time.Duration
	}{
		{"max-age=300", 5 * time.Minute},
		{"public, max-age=43200, must-revalidate", 12 * time.Hour},
		{"no-cache", 0},
		{"", 0},
		{"max-age=abc", 0},
	}
	for _, tc := range cases {
		if got := maxAge(tc.cc); got != tc.want {
			t.Errorf("maxAge(%q) = %v, want %v", tc.cc, got, tc.want)
		}
	}
	if parseRetryAfter("3") != 3*time.Second || parseRetryAfter("") != 0 || parseRetryAfter("-1") != 0 {
		t.Error("parseRetryAfter")
	}
}
