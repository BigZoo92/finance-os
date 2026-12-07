// Package chesscom collects the Chess.com Published-Data API (PubAPI) for the
// enabled chess targets: profile, stats, the monthly archive list and the monthly
// game archives (JSON, the PGN of each game inside).
//
// PubAPI rules applied here (https://www.chess.com/news/view/published-data-api and
// https://support.chess.com/en/articles/9650547-what-is-the-pubapi-and-how-do-i-use-it,
// read 2026-12-07):
//   - serial access only: one request at a time, never in parallel (429 otherwise);
//   - an identifying User-Agent with contact information;
//   - ETag/Last-Modified revalidation with If-None-Match/If-Modified-Since (304);
//   - data is refreshed at most every 12 to 24 hours and may be served from cache:
//     it is never real time.
package chesscom

import (
	"context"
	"fmt"
	"log/slog"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"time"

	"finance-os/collector/internal/collect"
	"finance-os/collector/internal/fetch"
	"finance-os/collector/internal/ingest"
)

// BaseURL is the production PubAPI root.
const BaseURL = "https://api.chess.com/pub"

// UserAgent builds the identifying User-Agent the PubAPI asks for.
func UserAgent(version, contact string) string {
	return fmt.Sprintf("BigZoo-OS-collector/%s (personal archive sync; contact: %s)", version, contact)
}

type Collector struct {
	BaseURL     string
	Client      fetch.Client // template; each run gets its own budget
	Store       ingest.Store
	Logger      *slog.Logger
	Now         func() time.Time
	MaxRequests int
	MinGap      time.Duration
}

var (
	usernameRe = regexp.MustCompile(`^[a-z0-9_-]{1,50}$`)
	archiveRe  = regexp.MustCompile(`/games/(\d{4})/(\d{2})$`)
)

// targetCursor is stored as (chesscom, "target:<username>").
type targetCursor struct {
	Months []string `json:"months"` // every archive month announced by the archive list, "YYYY-MM"
	Done   []string `json:"done"`   // closed months already stored (never fetched again)
}

func (c *Collector) Name() string { return ingest.ProviderChesscom }

// Run collects every enabled target serially.
func (c *Collector) Run(ctx context.Context, report *collect.Report) error {
	client := c.Client
	client.Budget = fetch.NewBudget(c.MaxRequests)
	s := &collect.Session{
		Provider: ingest.ProviderChesscom, Store: c.Store, Client: &client,
		Logger: c.Logger, Now: c.Now, MinGap: c.MinGap, Report: report,
	}
	targets, err := c.Store.EnabledTargets(ctx, ingest.ProviderChesscom)
	if err != nil {
		return fmt.Errorf("%w: list targets: %w", collect.ErrStore, err)
	}
	report.Targets = len(targets)
	for _, t := range targets {
		if err := c.collectUser(ctx, s, t); err != nil {
			return err
		}
	}
	return nil
}

func (c *Collector) collectUser(ctx context.Context, s *collect.Session, t ingest.Target) error {
	user := strings.ToLower(t.TargetKey)
	if !usernameRe.MatchString(user) {
		s.Fail(ctx, "target", collect.ErrInvalidTarget)
		return nil
	}
	base := strings.TrimRight(c.BaseURL, "/") + "/player/" + url.PathEscape(user)
	simple := []struct{ kind, key, url string }{
		{"profile", "chesscom:profile:" + user, base},
		{"stats", "chesscom:stats:" + user, base + "/stats"},
	}
	for _, r := range simple {
		if _, _, err := s.Fetch(ctx, collect.Spec{Key: r.key, URL: r.url, Scope: fetch.Scope{Routing: "pubapi", Method: r.kind}}); err != nil {
			if s.Fail(ctx, r.kind, err) {
				return err
			}
			if collect.Code(err) == collect.CodeNotFound || collect.Code(err) == collect.CodeGone {
				return nil // unknown or closed account: nothing else to fetch
			}
		}
	}

	var cur targetCursor
	if _, err := c.Store.Cursor(ctx, s.Provider, "target:"+user, &cur); err != nil {
		return fmt.Errorf("%w: read target cursor: %w", collect.ErrStore, err)
	}
	outcome, payload, err := s.Fetch(ctx, collect.Spec{
		Key: "chesscom:archives:" + user, URL: base + "/games/archives",
		Scope: fetch.Scope{Routing: "pubapi", Method: "archives"},
	})
	if err != nil {
		if s.Fail(ctx, "archives", err) {
			return err
		}
	}
	if err == nil && (outcome == collect.Inserted || outcome == collect.Unchanged) {
		cur.Months = archiveMonths(payload)
		if err := c.saveCursor(ctx, user, cur); err != nil {
			return err
		}
	}

	for _, month := range c.plan(cur) {
		recent := month >= previousMonth(c.Now())
		year, mm, _ := strings.Cut(month, "-")
		_, _, err := s.Fetch(ctx, collect.Spec{
			Key:      "chesscom:archive:" + user + ":" + month,
			URL:      base + "/games/" + year + "/" + mm,
			Scope:    fetch.Scope{Routing: "pubapi", Method: "archive"},
			Minimize: minimizeArchive,
		})
		if err != nil {
			if s.Fail(ctx, "archive "+month, err) {
				return err
			}
			continue
		}
		if !recent {
			cur.Done = append(cur.Done, month)
			slices.Sort(cur.Done)
			if err := c.saveCursor(ctx, user, cur); err != nil {
				return err
			}
		}
	}
	return nil
}

// plan orders the months to fetch: the current and previous months first (late
// corrections, always revalidated), then the backfill of closed months not stored
// yet, newest first so that a run cut by its budget resumes where it stopped.
func (c *Collector) plan(cur targetCursor) []string {
	cutoff := previousMonth(c.Now())
	var recent, backfill []string
	for _, m := range cur.Months {
		switch {
		case m >= cutoff:
			recent = append(recent, m)
		case !slices.Contains(cur.Done, m):
			backfill = append(backfill, m)
		}
	}
	slices.Sort(recent)
	slices.Reverse(recent)
	slices.Sort(backfill)
	slices.Reverse(backfill)
	return append(recent, backfill...)
}

func (c *Collector) saveCursor(ctx context.Context, user string, cur targetCursor) error {
	if err := c.Store.PutCursor(ctx, ingest.ProviderChesscom, "target:"+user, cur); err != nil {
		return fmt.Errorf("%w: write target cursor: %w", collect.ErrStore, err)
	}
	return nil
}

// archiveMonths reads `{"archives": [".../games/2026/11", ...]}`. Only the YYYY/MM
// suffix is kept: archive URLs are rebuilt from BaseURL, never followed verbatim.
func archiveMonths(payload any) []string {
	obj, _ := payload.(map[string]any)
	list, _ := obj["archives"].([]any)
	var out []string
	for _, v := range list {
		s, _ := v.(string)
		if m := archiveRe.FindStringSubmatch(s); m != nil && m[2] >= "01" && m[2] <= "12" {
			out = append(out, m[1]+"-"+m[2])
		}
	}
	slices.Sort(out)
	return slices.Compact(out)
}

// minimizeArchive drops `tcn` (Chess.com's compressed move list, redundant with the
// PGN) from each game. Everything else is public game data the normalizer needs.
func minimizeArchive(v any) any {
	obj, _ := v.(map[string]any)
	games, _ := obj["games"].([]any)
	for _, g := range games {
		if game, ok := g.(map[string]any); ok {
			delete(game, "tcn")
		}
	}
	return v
}

func previousMonth(now time.Time) string {
	y, m, _ := now.UTC().Date()
	return time.Date(y, m-1, 1, 0, 0, 0, 0, time.UTC).Format("2006-01")
}
