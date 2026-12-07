package ddragon

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"finance-os/collector/internal/collect"
	"finance-os/collector/internal/fetch"
	"finance-os/collector/internal/ingest"
)

func TestVersionsThenStaticFilesOnce(t *testing.T) {
	var mu sync.Mutex
	var calls []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		calls = append(calls, r.URL.Path)
		mu.Unlock()
		if r.Header.Get("X-Riot-Token") != "" {
			t.Error("Data Dragon must not receive a Riot key")
		}
		if r.URL.Path == "/api/versions.json" {
			_, _ = w.Write([]byte(`["16.24.1","16.23.1","../evil","lolpatch_7.20"]`))
			return
		}
		_, _ = w.Write([]byte(`{"type":"x","version":"16.24.1","data":{}}`))
	}))
	t.Cleanup(srv.Close)
	clock := time.Date(2026, 12, 7, 9, 0, 0, 0, time.UTC)
	store := ingest.NewMemoryStore()
	c := &Collector{
		BaseURL: srv.URL, Client: fetch.Client{HTTP: srv.Client()}, Store: store,
		Now: func() time.Time { return clock }, Versions: 2, Locales: []string{"fr_FR"}, MaxRequests: 50,
	}
	var r collect.Report
	if err := c.Run(context.Background(), &r); err != nil {
		t.Fatal(err)
	}
	if r.Inserted != 7 || len(r.Errors) != 0 {
		t.Fatalf("report %+v calls %v", r, calls)
	}
	for _, want := range []string{"/cdn/16.24.1/data/fr_FR/champion.json", "/cdn/16.23.1/data/fr_FR/runesReforged.json"} {
		if !strings.Contains(strings.Join(calls, " "), want) {
			t.Fatalf("missing %s in %v", want, calls)
		}
	}
	if strings.Contains(strings.Join(calls, " "), "evil") {
		t.Fatal("malformed version used in a URL")
	}

	calls = nil
	clock = clock.Add(2 * time.Hour)
	var second collect.Report
	if err := c.Run(context.Background(), &second); err != nil {
		t.Fatal(err)
	}
	if len(calls) != 1 || second.Fresh != 6 || second.Unchanged != 1 {
		t.Fatalf("static files must be fetched once per version: %v %+v", calls, second)
	}
}
