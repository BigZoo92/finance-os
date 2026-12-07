package riot

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"finance-os/collector/internal/fetch"
)

// Riot enforces an application limit per API key and routing value, and a method
// limit per endpoint and routing value (https://developer.riotgames.com/docs/portal,
// "Rate Limiting"). Responses announce both as `X-App-Rate-Limit: 20:1,100:120` and
// `X-Method-Rate-Limit`, with the current usage in the matching `-Count` headers.
// On 429, `X-Rate-Limit-Type` says which limit was hit and `Retry-After` how long to
// halt; without the type header the limit was a shared service limit.

// window is one "N requests per period" limit with a fixed window started by the
// first request, as Riot counts them.
type window struct {
	limit   int
	period  time.Duration
	count   int
	resetAt time.Time
}

type bucket struct {
	windows      []window
	blockedUntil time.Time
}

// Limit is one announced "limit:seconds" pair.
type Limit struct {
	Requests int
	Period   time.Duration
}

// RateLimiter implements fetch.Limiter with token windows per scope:
// "app|<routing>" and "method|<routing>|<method>". It is shared by every run of the
// process because the limits belong to the key, not to a run.
type RateLimiter struct {
	mu          sync.Mutex
	buckets     map[string]*bucket
	appDefaults []Limit
	// safety keeps a margin below each announced limit (requests per window).
	safety int
}

// NewRateLimiter seeds the application buckets with defaults used until the first
// response announces the real limits (the personal-key limits by default).
func NewRateLimiter(appDefaults []Limit) *RateLimiter {
	return &RateLimiter{buckets: map[string]*bucket{}, appDefaults: appDefaults, safety: 1}
}

// PersonalKeyLimits are the documented personal-key limits: 20 per second, 100 per two minutes.
var PersonalKeyLimits = []Limit{{20, time.Second}, {100, 2 * time.Minute}}

func appKey(s fetch.Scope) string    { return "app|" + s.Routing }
func methodKey(s fetch.Scope) string { return "method|" + s.Routing + "|" + s.Method }

func (l *RateLimiter) bucket(key string, defaults []Limit) *bucket {
	b, ok := l.buckets[key]
	if !ok {
		b = &bucket{}
		for _, d := range defaults {
			b.windows = append(b.windows, window{limit: d.Requests, period: d.Period})
		}
		l.buckets[key] = b
	}
	return b
}

// Wait blocks until both the application and the method buckets allow a request,
// then reserves it.
func (l *RateLimiter) Wait(ctx context.Context, s fetch.Scope) error {
	for {
		l.mu.Lock()
		now := time.Now()
		app := l.bucket(appKey(s), l.appDefaults)
		method := l.bucket(methodKey(s), nil)
		delay := max(l.delay(app, now), l.delay(method, now))
		if delay <= 0 {
			reserve(app, now)
			reserve(method, now)
			l.mu.Unlock()
			return nil
		}
		l.mu.Unlock()
		if err := fetch.SleepContext(ctx, delay); err != nil {
			return err
		}
	}
}

func (l *RateLimiter) delay(b *bucket, now time.Time) time.Duration {
	d := b.blockedUntil.Sub(now)
	for _, w := range b.windows {
		if now.Before(w.resetAt) && w.count >= max(w.limit-l.safety, 1) {
			d = max(d, w.resetAt.Sub(now))
		}
	}
	return d
}

func reserve(b *bucket, now time.Time) {
	for i := range b.windows {
		w := &b.windows[i]
		if !now.Before(w.resetAt) {
			w.count, w.resetAt = 0, now.Add(w.period)
		}
		w.count++
	}
}

// Observe updates limits and counts from the response headers and applies Retry-After.
func (l *RateLimiter) Observe(s fetch.Scope, status int, h http.Header) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	app := l.bucket(appKey(s), l.appDefaults)
	method := l.bucket(methodKey(s), nil)
	apply := func(b *bucket, limitHeader, countHeader string) {
		limits := ParseLimits(h.Get(limitHeader))
		if len(limits) == 0 {
			return
		}
		counts := map[time.Duration]int{}
		for _, c := range ParseLimits(h.Get(countHeader)) {
			counts[c.Period] = c.Requests
		}
		next := make([]window, 0, len(limits))
		for _, lim := range limits {
			w := window{limit: lim.Requests, period: lim.Period}
			for _, old := range b.windows {
				if old.period == lim.Period {
					w.count, w.resetAt = old.count, old.resetAt
				}
			}
			if c, ok := counts[lim.Period]; ok && c > w.count {
				w.count = c
				if !now.Before(w.resetAt) {
					w.resetAt = now.Add(w.period)
				}
			}
			next = append(next, w)
		}
		b.windows = next
	}
	apply(app, "X-App-Rate-Limit", "X-App-Rate-Limit-Count")
	apply(method, "X-Method-Rate-Limit", "X-Method-Rate-Limit-Count")
	if status != http.StatusTooManyRequests {
		return
	}
	retryAfter := time.Second
	if n, err := strconv.Atoi(strings.TrimSpace(h.Get("Retry-After"))); err == nil && n > 0 {
		retryAfter = time.Duration(n) * time.Second
	}
	until := now.Add(retryAfter)
	switch strings.ToLower(h.Get("X-Rate-Limit-Type")) {
	case "application":
		app.blockedUntil = until
	case "method":
		method.blockedUntil = until
	default:
		// Service limit (shared by all applications): only this request backs off,
		// which fetch.Client does with Retry-After as the floor.
	}
}

// ParseLimits parses "20:1,100:120" into limits; malformed pairs are skipped.
func ParseLimits(v string) []Limit {
	var out []Limit
	for pair := range strings.SplitSeq(v, ",") {
		n, secs, ok := strings.Cut(strings.TrimSpace(pair), ":")
		if !ok {
			continue
		}
		req, err1 := strconv.Atoi(n)
		sec, err2 := strconv.Atoi(secs)
		if err1 != nil || err2 != nil || req < 0 || sec <= 0 {
			continue
		}
		out = append(out, Limit{Requests: req, Period: time.Duration(sec) * time.Second})
	}
	return out
}
