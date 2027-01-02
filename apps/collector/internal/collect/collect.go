// Package collect holds what every provider run shares: the conditional
// fetch → minimize → canonical hash → idempotent insert → cursor sequence, the
// run report, and the error codes it records.
package collect

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"finance-os/collector/internal/fetch"
	"finance-os/collector/internal/ingest"
)

// Report summarizes one provider run. It is logged as the `collector run finished`
// event and stored as the (provider, "run:last") ingest_cursor row, which is what
// the reliability owner reads (no extra table in contract v1).
type Report struct {
	RunID           string         `json:"runId"`
	Provider        string         `json:"provider"`
	Status          string         `json:"status"` // ok | partial | failed | skipped
	StartedAt       time.Time      `json:"startedAt"`
	FinishedAt      time.Time      `json:"finishedAt"`
	Targets         int            `json:"targets"`
	Requests        int            `json:"requests"`
	Inserted        int            `json:"inserted"`    // new (resource, content) rows
	Unchanged       int            `json:"unchanged"`   // 200 whose content was already stored
	NotModified     int            `json:"notModified"` // 304
	Fresh           int            `json:"fresh"`       // skipped: cache still fresh or immutable and stored
	Errors          map[string]int `json:"errors"`      // error code -> count
	BudgetExhausted bool           `json:"budgetExhausted"`
	KeyType         string         `json:"keyType,omitempty"` // riot only
	Detail          string         `json:"detail,omitempty"`  // safe, fixed text (no payload, no URL)
}

// Error codes recorded in Report.Errors.
const (
	CodeBudget       = "budget_exhausted"
	CodeUnauthorized = "unauthorized"
	CodeNotFound     = "not_found"
	CodeGone         = "gone"
	CodeTooLarge     = "body_too_large"
	CodeInvalidJSON  = "invalid_json"
	CodeCanceled     = "canceled"
	CodeNetwork      = "network"
	CodeStore        = "store"
	CodeInvalid      = "invalid_target"
)

// Code classifies an error into a stable, non-sensitive code.
func Code(err error) string {
	var se *fetch.StatusError
	switch {
	case err == nil:
		return ""
	case errors.Is(err, fetch.ErrBudgetExhausted):
		return CodeBudget
	case errors.Is(err, fetch.ErrUnauthorized):
		return CodeUnauthorized
	case errors.Is(err, fetch.ErrBodyTooLarge):
		return CodeTooLarge
	case errors.Is(err, ingest.ErrNotJSON):
		return CodeInvalidJSON
	case errors.Is(err, context.Canceled), errors.Is(err, context.DeadlineExceeded):
		return CodeCanceled
	case errors.Is(err, ErrStore):
		return CodeStore
	case errors.Is(err, ErrInvalidTarget):
		return CodeInvalid
	case errors.As(err, &se) && se.Status == 404:
		return CodeNotFound
	case errors.As(err, &se) && se.Status == 410:
		return CodeGone
	case errors.As(err, &se):
		return fmt.Sprintf("http_%d", se.Status)
	default:
		return CodeNetwork
	}
}

// ErrStore wraps persistence failures; ErrInvalidTarget wraps bad ingest_target rows.
var (
	ErrStore         = errors.New("store")
	ErrInvalidTarget = errors.New("invalid target")
)

// Fatal reports errors that end the provider run: no budget, rejected credentials,
// cancellation, or the database being unavailable.
func Fatal(err error) bool {
	switch Code(err) {
	case CodeBudget, CodeUnauthorized, CodeCanceled, CodeStore:
		return true
	}
	return false
}

// Session is one provider run.
type Session struct {
	Provider string
	Store    ingest.Store
	Client   *fetch.Client
	Logger   *slog.Logger
	Now      func() time.Time
	MinGap   time.Duration // pause between two requests (Chess.com politeness)
	Report   *Report
	sent     bool
}

// Outcome of one resource.
type Outcome int

const (
	Fresh Outcome = iota
	NotModified
	Unchanged
	Inserted
)

// Spec describes one resource.
type Spec struct {
	Key   string
	URL   string
	Scope fetch.Scope
	// TTL applies when the response has no Cache-Control max-age (0: always revalidate).
	TTL time.Duration
	// Minimize removes what must not be stored; nil keeps the payload as is.
	Minimize func(any) any
}

type resourceCursor struct {
	ETag         string    `json:"etag,omitempty"`
	LastModified string    `json:"lastModified,omitempty"`
	FetchedAt    time.Time `json:"fetchedAt"`
	FreshUntil   time.Time `json:"freshUntil"`
	SHA256       string    `json:"sha256,omitempty"`
}

func resourceScope(key string) string { return "res:" + key }

// Fetch runs the conditional sequence for one resource. The decoded, minimized
// payload is returned on 200 only.
func (s *Session) Fetch(ctx context.Context, spec Spec) (Outcome, any, error) {
	var cur resourceCursor
	if _, err := s.Store.Cursor(ctx, s.Provider, resourceScope(spec.Key), &cur); err != nil {
		return 0, nil, fmt.Errorf("%w: read cursor: %w", ErrStore, err)
	}
	now := s.Now()
	if now.Before(cur.FreshUntil) {
		s.Report.Fresh++
		return Fresh, nil, nil
	}
	if s.sent && s.MinGap > 0 {
		if err := fetch.SleepContext(ctx, s.MinGap); err != nil {
			return 0, nil, err
		}
	}
	s.sent = true
	before := s.Client.Budget.Used()
	resp, err := s.Client.Get(ctx, fetch.Request{URL: spec.URL, Scope: spec.Scope, ETag: cur.ETag, LastModified: cur.LastModified})
	s.Report.Requests += s.Client.Budget.Used() - before
	if err != nil {
		return 0, nil, err
	}
	fetchedAt := s.Now()
	ttl := resp.MaxAge
	if ttl == 0 {
		ttl = spec.TTL
	}
	next := resourceCursor{ETag: cur.ETag, LastModified: cur.LastModified, FetchedAt: fetchedAt, FreshUntil: fetchedAt.Add(ttl), SHA256: cur.SHA256}
	outcome := NotModified
	var payload any
	if resp.Status == 200 {
		decoded, err := ingest.Decode(resp.Body)
		if err != nil {
			return 0, nil, err
		}
		if spec.Minimize != nil {
			decoded = spec.Minimize(decoded)
		}
		doc, err := ingest.NewDocument(s.Provider, spec.Key, fetchedAt, resp.Status, resp.ETag, resp.LastModified, decoded)
		if err != nil {
			return 0, nil, err
		}
		inserted, err := s.Store.InsertDocument(ctx, doc)
		if err != nil {
			return 0, nil, fmt.Errorf("%w: insert document: %w", ErrStore, err)
		}
		outcome, payload = Unchanged, decoded
		if inserted {
			outcome = Inserted
		}
		next.ETag, next.LastModified, next.SHA256 = resp.ETag, resp.LastModified, doc.ContentSHA256
	}
	if err := s.Store.PutCursor(ctx, s.Provider, resourceScope(spec.Key), next); err != nil {
		return 0, nil, fmt.Errorf("%w: write cursor: %w", ErrStore, err)
	}
	switch outcome {
	case Inserted:
		s.Report.Inserted++
	case Unchanged:
		s.Report.Unchanged++
	case NotModified:
		s.Report.NotModified++
	}
	return outcome, payload, nil
}

// Fail records a non-fatal error against the report and reports whether the run
// must stop.
func (s *Session) Fail(ctx context.Context, what string, err error) bool {
	code := Code(err)
	if s.Report.Errors == nil {
		s.Report.Errors = map[string]int{}
	}
	s.Report.Errors[code]++
	if code == CodeBudget {
		s.Report.BudgetExhausted = true
	}
	if s.Logger != nil {
		s.Logger.LogAttrs(ctx, slog.LevelWarn, "collector resource failed",
			slog.String("provider", s.Provider), slog.String("resource", what), slog.String("code", code))
	}
	return Fatal(err)
}
