package chesscom

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"finance-os/collector/internal/collect"
	"finance-os/collector/internal/fetch"
	"finance-os/collector/internal/ingest"
)

// fakePubAPI serves fixed documents with ETags, answers 304 on a matching
// If-None-Match, and records concurrency and the paths requested.
type fakePubAPI struct {
	mu        sync.Mutex
	docs      map[string]string
	hits      map[string]int
	inflight  atomic.Int32
	maxFlight atomic.Int32
	userAgent string
	throttle  int // answer 429 to this many first requests
}

func newFake() *fakePubAPI {
	return &fakePubAPI{docs: map[string]string{}, hits: map[string]int{}}
}

func (f *fakePubAPI) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	n := f.inflight.Add(1)
	defer f.inflight.Add(-1)
	for {
		m := f.maxFlight.Load()
		if n <= m || f.maxFlight.CompareAndSwap(m, n) {
			break
		}
	}
	time.Sleep(time.Millisecond) // widen the window in which parallel calls would overlap
	f.mu.Lock()
	defer f.mu.Unlock()
	f.hits[r.URL.Path]++
	f.userAgent = r.Header.Get("User-Agent")
	if f.throttle > 0 {
		f.throttle--
		w.WriteHeader(http.StatusTooManyRequests)
		return
	}
	body, ok := f.docs[r.URL.Path]
	if !ok {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	etag := `"` + ingestHash(body) + `"`
	if r.Header.Get("If-None-Match") == etag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	w.Header().Set("ETag", etag)
	w.Header().Set("Last-Modified", "Sun, 06 Dec 2026 10:00:00 GMT")
	_, _ = w.Write([]byte(body))
}

func ingestHash(s string) string {
	v, _ := ingest.Decode([]byte(s))
	_, h, _ := ingest.Canonical(v)
	return h[:16]
}

func (f *fakePubAPI) hit(path string) int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.hits[path]
}

var now = time.Date(2026, 12, 7, 9, 0, 0, 0, time.UTC)

func seed(f *fakePubAPI, user string, months ...string) {
	p := "/pub/player/" + user
	f.docs[p] = `{"username":"` + user + `","player_id":1,"status":"basic"}`
	f.docs[p+"/stats"] = `{"chess_rapid":{"last":{"rating":1500}}}`
	var urls []string
	for _, m := range months {
		y, mm, _ := strings.Cut(m, "-")
		urls = append(urls, `"https://api.chess.com/pub/player/`+user+`/games/`+y+`/`+mm+`"`)
		f.docs[p+"/games/"+y+"/"+mm] = `{"games":[{"url":"https://www.chess.com/game/live/` + y + mm + `","pgn":"[Event \"Live Chess\"]\n1. e4 e5 *","time_control":"600","end_time":1700000000,"rated":true,"tcn":"mC0K","white":{"username":"` + user + `","rating":1500,"result":"win"},"black":{"username":"opponent","rating":1490,"result":"resigned"}}]}`
	}
	f.docs[p+"/games/archives"] = `{"archives":[` + strings.Join(urls, ",") + `]}`
}

func newCollector(t *testing.T, f *fakePubAPI, store ingest.Store, maxRequests int) *Collector {
	t.Helper()
	srv := httptest.NewServer(f)
	t.Cleanup(srv.Close)
	return &Collector{
		BaseURL: srv.URL + "/pub",
		Client: fetch.Client{
			HTTP:       srv.Client(),
			Header:     http.Header{"User-Agent": {UserAgent("test", "ops@example.invalid")}},
			MaxRetries: 2,
			Sleep:      func(context.Context, time.Duration) error { return nil },
		},
		Store:       store,
		Now:         func() time.Time { return now },
		MaxRequests: maxRequests,
	}
}

func run(t *testing.T, c *Collector) collect.Report {
	t.Helper()
	var r collect.Report
	if err := c.Run(context.Background(), &r); err != nil && !collect.Fatal(err) {
		t.Fatalf("run: %v", err)
	}
	return r
}

func target(user string) ingest.Target {
	return ingest.Target{Provider: ingest.ProviderChesscom, TargetKey: user, Config: json.RawMessage(`{}`)}
}

func TestBackfillThenIncremental(t *testing.T) {
	f := newFake()
	seed(f, "magnus", "2026-09", "2026-10", "2026-11", "2026-12")
	store := ingest.NewMemoryStore(target("Magnus"))
	c := newCollector(t, f, store, 100)

	first := run(t, c)
	if first.Inserted != 7 || first.Requests != 7 || len(first.Errors) != 0 {
		t.Fatalf("first run: %+v", first)
	}
	if f.maxFlight.Load() != 1 {
		t.Fatalf("PubAPI must be called serially, saw %d parallel requests", f.maxFlight.Load())
	}
	if !strings.HasPrefix(f.userAgent, "BigZoo-OS-collector/test") || !strings.Contains(f.userAgent, "contact: ops@example.invalid") {
		t.Fatalf("User-Agent lacks identification: %q", f.userAgent)
	}
	for _, d := range store.Documents() {
		if strings.Contains(string(d.Payload), `"tcn"`) {
			t.Fatalf("%s kept tcn", d.ResourceKey)
		}
		if d.Provider != "chesscom" || d.HTTPStatus != 200 || d.ETag == "" || d.SchemaVersion != 1 {
			t.Fatalf("bad document %+v", d)
		}
	}
	if got := store.RawCursor("chesscom", "target:magnus"); !strings.Contains(got, `"done":["2026-09","2026-10"]`) {
		t.Fatalf("closed months not marked done: %s", got)
	}

	second := run(t, c)
	if second.Inserted != 0 || second.NotModified != 5 || second.Requests != 5 {
		t.Fatalf("second run should revalidate profile, stats, list and the two open months only: %+v", second)
	}
	if f.hit("/pub/player/magnus/games/2026/09") != 1 || f.hit("/pub/player/magnus/games/2026/12") != 2 {
		t.Fatal("closed months must be fetched once, open months revalidated")
	}
	if len(store.Documents()) != 7 {
		t.Fatalf("idempotency broken: %d documents", len(store.Documents()))
	}
}

func TestChangedOpenMonthAddsANewVersion(t *testing.T) {
	f := newFake()
	seed(f, "magnus", "2026-12")
	store := ingest.NewMemoryStore(target("magnus"))
	c := newCollector(t, f, store, 100)
	run(t, c)
	f.docs["/pub/player/magnus/games/2026/12"] = `{"games":[]}`
	r := run(t, c)
	if r.Inserted != 1 {
		t.Fatalf("a changed archive is a new (resource, content) row: %+v", r)
	}
}

func TestBudgetCutResumesNextRun(t *testing.T) {
	f := newFake()
	seed(f, "magnus", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12")
	store := ingest.NewMemoryStore(target("magnus"))
	c := newCollector(t, f, store, 6)
	r := run(t, c)
	if !r.BudgetExhausted || r.Requests != 6 {
		t.Fatalf("want a budget cut after 6 requests: %+v", r)
	}
	c.MaxRequests = 100
	run(t, c)
	for _, m := range []string{"06", "07", "08", "09", "10"} {
		if f.hit("/pub/player/magnus/games/2026/"+m) != 1 {
			t.Fatalf("month %s fetched %d times", m, f.hit("/pub/player/magnus/games/2026/"+m))
		}
	}
}

func TestRateLimitedRequestIsRetried(t *testing.T) {
	f := newFake()
	seed(f, "magnus")
	f.throttle = 1
	store := ingest.NewMemoryStore(target("magnus"))
	r := run(t, newCollector(t, f, store, 100))
	if len(r.Errors) != 0 || r.Inserted != 3 || r.Requests != 4 {
		t.Fatalf("429 must be retried: %+v", r)
	}
}

func TestUnknownAndInvalidTargetsDoNotStopOthers(t *testing.T) {
	f := newFake()
	seed(f, "zeta")
	store := ingest.NewMemoryStore(target("ghost"), target("../admin"), target("zeta"))
	r := run(t, newCollector(t, f, store, 100))
	if r.Errors[collect.CodeNotFound] != 1 || r.Errors[collect.CodeInvalid] != 1 || r.Inserted != 3 {
		t.Fatalf("got %+v", r)
	}
	if f.hit("/pub/player/ghost/stats") != 0 {
		t.Fatal("a missing account must not be queried further")
	}
}

func TestArchiveListIsNeverFollowedVerbatim(t *testing.T) {
	got := archiveMonths(map[string]any{"archives": []any{
		"https://evil.example/pub/player/x/games/2026/11",
		"https://api.chess.com/pub/player/x/games/2026/13",
		"https://api.chess.com/pub/player/x/games/2026/10",
		"not a url",
		42,
	}})
	if strings.Join(got, ",") != "2026-10,2026-11" {
		t.Fatalf("got %v", got)
	}
}
