package riot

import (
	"context"
	"net/http"
	"testing"
	"testing/synctest"
	"time"

	"finance-os/collector/internal/fetch"
)

var euw = fetch.Scope{Routing: "euw1", Method: "summoner-v4.by-puuid"}

func TestParseLimits(t *testing.T) {
	got := ParseLimits("20:1, 100:120,bad,5:0,7:x")
	want := []Limit{{20, time.Second}, {100, 2 * time.Minute}}
	if len(got) != len(want) || got[0] != want[0] || got[1] != want[1] {
		t.Fatalf("got %v", got)
	}
}

func TestDefaultsThrottleBeforeHeadersAreSeen(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		l := NewRateLimiter([]Limit{{3, time.Second}})
		start := time.Now()
		for range 4 { // safety margin 1: two per window
			if err := l.Wait(t.Context(), euw); err != nil {
				t.Fatal(err)
			}
		}
		if waited := time.Since(start); waited != time.Second {
			t.Fatalf("4 requests under a 3/s limit with margin 1 should wait exactly 1s, waited %v", waited)
		}
	})
}

func TestHeaderCountsOverrideLocalState(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		l := NewRateLimiter(PersonalKeyLimits)
		if err := l.Wait(t.Context(), euw); err != nil {
			t.Fatal(err)
		}
		h := http.Header{}
		h.Set("X-App-Rate-Limit", "20:1,100:120")
		h.Set("X-App-Rate-Limit-Count", "1:1,99:120") // another process used the key
		l.Observe(euw, 200, h)
		start := time.Now()
		if err := l.Wait(t.Context(), euw); err != nil {
			t.Fatal(err)
		}
		if waited := time.Since(start); waited != 2*time.Minute {
			t.Fatalf("app window full: want a 2 min wait, got %v", waited)
		}
	})
}

func TestRoutingValuesHaveIndependentBuckets(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		l := NewRateLimiter([]Limit{{2, time.Minute}})
		other := fetch.Scope{Routing: "europe", Method: "match-v5.by-id"}
		start := time.Now()
		for _, s := range []fetch.Scope{euw, other} {
			if err := l.Wait(t.Context(), s); err != nil {
				t.Fatal(err)
			}
		}
		if time.Since(start) != 0 {
			t.Fatal("different routing values must not share an application bucket")
		}
	})
}

func TestRetryAfterBlocksTheAnnouncedScope(t *testing.T) {
	cases := []struct {
		limitType  string
		sameMethod time.Duration
		other      time.Duration
	}{
		{"method", 10 * time.Second, 0},
		{"application", 10 * time.Second, 10 * time.Second},
		{"", 0, 0}, // service limit: only the failing request backs off (in fetch)
	}
	for _, tc := range cases {
		t.Run("type="+tc.limitType, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				l := NewRateLimiter(PersonalKeyLimits)
				h := http.Header{}
				h.Set("Retry-After", "10")
				if tc.limitType != "" {
					h.Set("X-Rate-Limit-Type", tc.limitType)
				}
				l.Observe(euw, http.StatusTooManyRequests, h)
				measure := func(s fetch.Scope) time.Duration {
					start := time.Now()
					if err := l.Wait(t.Context(), s); err != nil {
						t.Fatal(err)
					}
					return time.Since(start)
				}
				otherMethod := fetch.Scope{Routing: euw.Routing, Method: "league-v4.by-puuid"}
				if got := measure(otherMethod); got != tc.other {
					t.Errorf("other method waited %v, want %v", got, tc.other)
				}
				if got := measure(euw); got != tc.sameMethod && got != tc.sameMethod-tc.other {
					t.Errorf("same method waited %v, want %v", got, tc.sameMethod)
				}
			})
		})
	}
}

func TestWaitHonorsCancellation(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		l := NewRateLimiter(PersonalKeyLimits)
		h := http.Header{}
		h.Set("Retry-After", "600")
		h.Set("X-Rate-Limit-Type", "application")
		l.Observe(euw, http.StatusTooManyRequests, h)
		ctx, cancel := context.WithTimeout(t.Context(), time.Second)
		defer cancel()
		if err := l.Wait(ctx, euw); err == nil {
			t.Fatal("want a context error")
		}
	})
}
