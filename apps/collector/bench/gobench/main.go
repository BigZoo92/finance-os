// Command gobench runs the production Chess.com collector pipeline (fetch, decode,
// minimize, canonical hash, idempotent insert, cursors) against the fake server with
// an in-memory store and pacing disabled, and prints one JSON result line.
package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"slices"
	"sync"
	"time"

	"finance-os/collector/internal/chesscom"
	"finance-os/collector/internal/collect"
	"finance-os/collector/internal/fetch"
	"finance-os/collector/internal/ingest"
)

// timing measures each request from send to body fully read.
type timing struct {
	next http.RoundTripper
	mu   sync.Mutex
	ms   []float64
}

type timedBody struct {
	io.ReadCloser
	start time.Time
	t     *timing
}

func (b *timedBody) Close() error {
	b.t.mu.Lock()
	b.t.ms = append(b.t.ms, float64(time.Since(b.start).Microseconds())/1000)
	b.t.mu.Unlock()
	return b.ReadCloser.Close()
}

func (t *timing) RoundTrip(r *http.Request) (*http.Response, error) {
	start := time.Now()
	resp, err := t.next.RoundTrip(r)
	if err == nil {
		resp.Body = &timedBody{ReadCloser: resp.Body, start: start, t: t}
	}
	return resp, err
}

func main() {
	flag.Parse()
	base := flag.Arg(0) // fake server base URL, e.g. http://127.0.0.1:1234/pub
	if base == "" {
		log.Fatal("usage: gobench <base url>")
	}
	tm := &timing{next: http.DefaultTransport}
	store := ingest.NewMemoryStore(ingest.Target{Provider: ingest.ProviderChesscom, TargetKey: "bench_player", Config: json.RawMessage(`{}`)})
	c := &chesscom.Collector{
		BaseURL:     base,
		Client:      fetch.Client{HTTP: &http.Client{Transport: tm, Timeout: time.Minute}, Header: http.Header{"User-Agent": {"bench"}}, MaxBody: 256 << 20},
		Store:       store,
		Now:         func() time.Time { return time.Date(2026, 12, 7, 0, 0, 0, 0, time.UTC) },
		MaxRequests: 10000,
	}
	var rep collect.Report
	start := time.Now()
	if err := c.Run(context.Background(), &rep); err != nil {
		log.Fatal(err)
	}
	elapsed := time.Since(start)
	var bytes int
	for _, d := range store.Documents() {
		bytes += len(d.Payload)
	}
	slices.Sort(tm.ms)
	out, _ := json.Marshal(map[string]any{
		"impl": "go", "documents": len(store.Documents()), "requests": rep.Requests,
		"elapsedMs": elapsed.Milliseconds(), "docsPerSec": float64(len(store.Documents())) / elapsed.Seconds(),
		"storedMiB": float64(bytes) / (1 << 20), "p50Ms": pct(tm.ms, 0.50), "p95Ms": pct(tm.ms, 0.95),
	})
	fmt.Fprintln(os.Stdout, string(out))
}

func pct(sorted []float64, p float64) float64 {
	if len(sorted) == 0 {
		return 0
	}
	return sorted[min(len(sorted)-1, int(p*float64(len(sorted))))]
}
