// Package ddragon collects Riot's Data Dragon static data (no key): the version
// list and, for the newest versions, champion, item and rune JSON per locale.
// URLs from https://developer.riotgames.com/docs/lol#data-dragon (read 2026-12-07).
package ddragon

import (
	"context"
	"fmt"
	"log/slog"
	"regexp"
	"time"

	"finance-os/collector/internal/collect"
	"finance-os/collector/internal/fetch"
	"finance-os/collector/internal/ingest"
)

// BaseURL is the production Data Dragon root.
const BaseURL = "https://ddragon.leagueoflegends.com"

// Files collected per version and locale.
var Files = []string{"champion", "item", "runesReforged"}

type Collector struct {
	BaseURL     string
	Client      fetch.Client
	Store       ingest.Store
	Logger      *slog.Logger
	Now         func() time.Time
	Versions    int
	Locales     []string
	MaxRequests int
}

var versionRe = regexp.MustCompile(`^[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}$`)

type versionsCursor struct {
	Latest []string `json:"latest"`
}

func (c *Collector) Name() string { return ingest.ProviderDDragon }

func (c *Collector) Run(ctx context.Context, report *collect.Report) error {
	client := c.Client
	client.Budget = fetch.NewBudget(c.MaxRequests)
	s := &collect.Session{Provider: ingest.ProviderDDragon, Store: c.Store, Client: &client, Logger: c.Logger, Now: c.Now, Report: report}

	var cur versionsCursor
	if _, err := c.Store.Cursor(ctx, ingest.ProviderDDragon, "versions", &cur); err != nil {
		return fmt.Errorf("%w: read versions cursor: %w", collect.ErrStore, err)
	}
	outcome, payload, err := s.Fetch(ctx, collect.Spec{
		Key: "ddragon:versions", URL: c.BaseURL + "/api/versions.json",
		Scope: fetch.Scope{Routing: "ddragon", Method: "versions"}, TTL: time.Hour,
	})
	if err != nil {
		if s.Fail(ctx, "versions", err) {
			return err
		}
	}
	if err == nil && (outcome == collect.Inserted || outcome == collect.Unchanged) {
		cur.Latest = newest(payload, c.Versions)
		if err := c.Store.PutCursor(ctx, ingest.ProviderDDragon, "versions", cur); err != nil {
			return fmt.Errorf("%w: write versions cursor: %w", collect.ErrStore, err)
		}
	}
	for _, v := range cur.Latest {
		for _, locale := range c.Locales {
			for _, file := range Files {
				key := "ddragon:" + file + ":" + v + ":" + locale
				stored, err := c.Store.HasResource(ctx, ingest.ProviderDDragon, key)
				if err != nil {
					return fmt.Errorf("%w: %w", collect.ErrStore, err)
				}
				if stored {
					report.Fresh++ // a published version never changes
					continue
				}
				_, _, err = s.Fetch(ctx, collect.Spec{
					Key: key, URL: c.BaseURL + "/cdn/" + v + "/data/" + locale + "/" + file + ".json",
					Scope: fetch.Scope{Routing: "ddragon", Method: file},
				})
				if err != nil && s.Fail(ctx, file, err) {
					return err
				}
			}
		}
	}
	return nil
}

// newest returns the first n well-formed versions of versions.json (newest first).
func newest(payload any, n int) []string {
	list, _ := payload.([]any)
	var out []string
	for _, v := range list {
		if s, ok := v.(string); ok && versionRe.MatchString(s) && len(out) < n {
			out = append(out, s)
		}
	}
	return out
}
