// Package fetch is the collector's only path to the network: GET requests with a
// per-run request budget, a body limit, conditional headers, a pluggable rate
// limiter, and bounded retries with full jitter for 429 and 5xx answers.
package fetch

import (
	"context"
	crand "crypto/rand"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math/rand/v2"
	"net/http"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
)

// Errors with a stable code; callers map them to run report error codes.
var (
	ErrBudgetExhausted = errors.New("request budget exhausted")
	ErrBodyTooLarge    = errors.New("response body exceeds limit")
	ErrUnauthorized    = errors.New("provider rejected the credentials")
)

// Limiter gates requests per scope. Wait blocks until a request may be sent;
// Observe feeds the response headers back (Riot rate-limit headers).
type Limiter interface {
	Wait(ctx context.Context, scope Scope) error
	Observe(scope Scope, status int, header http.Header)
}

// Scope identifies the rate-limit buckets of a request: the routing value (host)
// and the method (endpoint) id. Providers without per-method limits leave Method empty.
type Scope struct {
	Routing string
	Method  string
}

// Request is one GET.
type Request struct {
	URL          string
	Scope        Scope
	ETag         string // sent as If-None-Match when set
	LastModified string // sent as If-Modified-Since when set
}

// Response is a fully read answer. Body is nil for 304.
type Response struct {
	Status       int
	Body         []byte
	ETag         string
	LastModified string
	MaxAge       time.Duration // from Cache-Control max-age, 0 when absent
	Attempts     int
	Duration     time.Duration
}

// Budget counts requests (including retries) against a per-run maximum.
// A zero or negative max means unlimited.
type Budget struct {
	max  int64
	used atomic.Int64
}

func NewBudget(max int) *Budget { return &Budget{max: int64(max)} }

func (b *Budget) take() bool {
	n := b.used.Add(1)
	if b.max > 0 && n > b.max {
		b.used.Add(-1)
		return false
	}
	return true
}

// Used returns the number of requests spent.
func (b *Budget) Used() int { return int(b.used.Load()) }

// Client is safe for sequential use by one provider; providers do not share one.
type Client struct {
	HTTP       *http.Client
	Header     http.Header // static headers (User-Agent, X-Riot-Token): never logged
	Limiter    Limiter     // optional
	Budget     *Budget
	MaxBody    int64
	MaxRetries int
	BaseDelay  time.Duration
	MaxDelay   time.Duration
	Logger     *slog.Logger
	// Sleep waits between retries; nil uses a context-aware timer.
	Sleep func(ctx context.Context, d time.Duration) error
}

// StatusError is a final non-success status (after retries).
type StatusError struct {
	Status int
	Method string
}

func (e *StatusError) Error() string {
	return fmt.Sprintf("%s: unexpected status %d", e.Method, e.Status)
}

// Get performs the request with retries. 200 and 304 return a Response; 401/403
// return ErrUnauthorized; any other final status returns *StatusError.
func (c *Client) Get(ctx context.Context, req Request) (Response, error) {
	start := time.Now()
	requestID := crand.Text()[:16] // correlates the attempts of one logical request in the logs
	maxRetries := max(c.MaxRetries, 0)
	for attempt := 1; ; attempt++ {
		if err := ctx.Err(); err != nil {
			return Response{}, err
		}
		if c.Budget != nil && !c.Budget.take() {
			return Response{}, ErrBudgetExhausted
		}
		if c.Limiter != nil {
			if err := c.Limiter.Wait(ctx, req.Scope); err != nil {
				return Response{}, err
			}
		}
		resp, retryAfter, err := c.do(ctx, req)
		resp.Attempts = attempt
		resp.Duration = time.Since(start)
		c.log(ctx, requestID, req, resp, attempt, err)
		retryable := err == nil && (resp.Status == http.StatusTooManyRequests || resp.Status >= 500)
		if err != nil {
			if ctx.Err() != nil || errors.Is(err, ErrBodyTooLarge) {
				return resp, err
			}
			retryable = true // transport error: retry within the bound
		}
		if !retryable {
			return c.finish(req, resp)
		}
		if attempt > maxRetries {
			if err != nil {
				return resp, fmt.Errorf("%s: %w", req.Scope.Method, err)
			}
			return resp, &StatusError{Status: resp.Status, Method: req.Scope.Method}
		}
		if err := c.sleep(ctx, c.backoff(attempt, retryAfter)); err != nil {
			return resp, err
		}
	}
}

func (c *Client) finish(req Request, resp Response) (Response, error) {
	switch {
	case resp.Status == http.StatusOK || resp.Status == http.StatusNotModified:
		return resp, nil
	case resp.Status == http.StatusUnauthorized || resp.Status == http.StatusForbidden:
		return resp, fmt.Errorf("%s: status %d: %w", req.Scope.Method, resp.Status, ErrUnauthorized)
	default:
		return resp, &StatusError{Status: resp.Status, Method: req.Scope.Method}
	}
}

func (c *Client) do(ctx context.Context, req Request) (Response, time.Duration, error) {
	hreq, err := http.NewRequestWithContext(ctx, http.MethodGet, req.URL, nil)
	if err != nil {
		return Response{}, 0, fmt.Errorf("build request: %w", err)
	}
	for k, vs := range c.Header {
		for _, v := range vs {
			hreq.Header.Add(k, v)
		}
	}
	hreq.Header.Set("Accept", "application/json")
	if req.ETag != "" {
		hreq.Header.Set("If-None-Match", req.ETag)
	}
	if req.LastModified != "" {
		hreq.Header.Set("If-Modified-Since", req.LastModified)
	}
	hresp, err := c.HTTP.Do(hreq)
	if err != nil {
		// url.Error carries the URL (never a credential: keys travel in headers).
		return Response{}, 0, err
	}
	defer hresp.Body.Close()
	if c.Limiter != nil {
		c.Limiter.Observe(req.Scope, hresp.StatusCode, hresp.Header)
	}
	resp := Response{
		Status:       hresp.StatusCode,
		ETag:         hresp.Header.Get("ETag"),
		LastModified: hresp.Header.Get("Last-Modified"),
		MaxAge:       maxAge(hresp.Header.Get("Cache-Control")),
	}
	retryAfter := parseRetryAfter(hresp.Header.Get("Retry-After"))
	if hresp.StatusCode != http.StatusOK {
		_, _ = io.Copy(io.Discard, io.LimitReader(hresp.Body, 64<<10)) // let the connection be reused
		return resp, retryAfter, nil
	}
	limit := c.MaxBody
	if limit <= 0 {
		limit = 32 << 20
	}
	body, err := io.ReadAll(io.LimitReader(hresp.Body, limit+1))
	if err != nil {
		return resp, retryAfter, fmt.Errorf("read body: %w", err)
	}
	if int64(len(body)) > limit {
		return resp, retryAfter, ErrBodyTooLarge
	}
	resp.Body = body
	return resp, retryAfter, nil
}

// backoff is exponential with full jitter, capped, and never shorter than Retry-After.
func (c *Client) backoff(attempt int, retryAfter time.Duration) time.Duration {
	base := c.BaseDelay
	if base <= 0 {
		base = time.Second
	}
	ceiling := c.MaxDelay
	if ceiling <= 0 {
		ceiling = 30 * time.Second
	}
	exp := min(base<<(attempt-1), ceiling)
	d := time.Duration(rand.Int64N(int64(exp) + 1))
	return max(d, retryAfter)
}

func (c *Client) sleep(ctx context.Context, d time.Duration) error {
	if c.Sleep != nil {
		return c.Sleep(ctx, d)
	}
	return SleepContext(ctx, d)
}

// SleepContext waits for d or until ctx is done.
func SleepContext(ctx context.Context, d time.Duration) error {
	if d <= 0 {
		return ctx.Err()
	}
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return nil
	}
}

func (c *Client) log(ctx context.Context, requestID string, req Request, resp Response, attempt int, err error) {
	if c.Logger == nil {
		return
	}
	attrs := []slog.Attr{
		slog.String("requestId", requestID),
		slog.String("routing", req.Scope.Routing),
		slog.String("method", req.Scope.Method),
		slog.Int("status", resp.Status),
		slog.Int("attempt", attempt),
		slog.Int64("durationMs", resp.Duration.Milliseconds()),
	}
	level := slog.LevelDebug
	if err != nil {
		level = slog.LevelWarn
		attrs = append(attrs, slog.String("error", redactURL(err.Error())))
	} else if resp.Status >= 400 {
		level = slog.LevelWarn
	}
	c.Logger.LogAttrs(ctx, level, "provider request", attrs...)
}

// redactURL drops query strings from error texts (defense in depth: no credential
// is ever put in a URL, but a provider redirect could carry one).
func redactURL(s string) string {
	if i := strings.IndexByte(s, '?'); i >= 0 {
		end := strings.IndexAny(s[i:], "\" ")
		if end < 0 {
			return s[:i] + "?<redacted>"
		}
		return s[:i] + "?<redacted>" + s[i+end:]
	}
	return s
}

func maxAge(cacheControl string) time.Duration {
	for part := range strings.SplitSeq(cacheControl, ",") {
		k, v, ok := strings.Cut(strings.TrimSpace(part), "=")
		if ok && strings.EqualFold(k, "max-age") {
			if n, err := strconv.Atoi(strings.Trim(v, `"`)); err == nil && n > 0 {
				return time.Duration(n) * time.Second
			}
		}
	}
	return 0
}

// parseRetryAfter accepts delta-seconds (Riot, RFC 9110) and HTTP dates.
func parseRetryAfter(v string) time.Duration {
	v = strings.TrimSpace(v)
	if v == "" {
		return 0
	}
	if n, err := strconv.Atoi(v); err == nil && n > 0 {
		return time.Duration(n) * time.Second
	}
	if t, err := http.ParseTime(v); err == nil {
		return max(time.Until(t), 0)
	}
	return 0
}
