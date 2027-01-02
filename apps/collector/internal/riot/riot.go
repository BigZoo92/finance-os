// Package riot collects League of Legends data from the Riot API for the enabled
// owner targets, and an optional bounded cohort sample.
//
// Policy (https://developer.riotgames.com/docs/portal, read 2026-12-07): a
// development key expires every 24 hours and a personal key is for the developer or
// a small private community; neither may run a public product. Data collected with
// such a key is owner-only: public features must not depend on it (contract §9).
// Rate limits are per key and per routing value (application) and per endpoint
// (method); see ratelimit.go. The key travels only in the X-Riot-Token header.
package riot

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"finance-os/collector/internal/collect"
	"finance-os/collector/internal/config"
	"finance-os/collector/internal/fetch"
	"finance-os/collector/internal/ingest"
)

// Host returns the API host for a routing value (platform or region). Routing values
// are validated against config.PlatformRegion / config.IsRegion before use.
type Host func(routing string) string

// ProductionHost is https://{routing}.api.riotgames.com.
func ProductionHost(routing string) string { return "https://" + routing + ".api.riotgames.com" }

type Collector struct {
	Host   Host
	Client fetch.Client // template: shared HTTP client and limiter, per-run budget
	Store  ingest.Store
	Logger *slog.Logger
	Now    func() time.Time
	Config config.Riot
}

// TargetConfig is ingest_target.config for provider riot
// (contracts/ingest-target.schema.json). Public identifiers only.
type TargetConfig struct {
	GameName        string   `json:"gameName"`
	TagLine         string   `json:"tagLine"`
	Platform        string   `json:"platform"`
	Region          string   `json:"region"`
	Queues          []int    `json:"queues"`
	ConsentedPuuids []string `json:"consentedPuuids"` // duo partners who recorded consent
}

type targetCursor struct {
	PUUID string `json:"puuid"`
}

var (
	puuidRe     = regexp.MustCompile(`^[A-Za-z0-9_-]{40,100}$`)
	targetKeyRe = regexp.MustCompile(`^\S{1,128}$`) // contracts/ingest-target.schema.json
	matchIDRe   = regexp.MustCompile(`^[A-Z0-9]{2,6}_[0-9]{1,20}$`)
)

// TTL fallbacks when Riot sends no Cache-Control max-age.
const (
	accountTTL    = 24 * time.Hour
	profileTTL    = time.Hour
	masteryTTL    = 6 * time.Hour
	challengesTTL = 6 * time.Hour
)

func (c *Collector) Name() string { return ingest.ProviderRiot }

func (c *Collector) Run(ctx context.Context, report *collect.Report) error {
	client := c.Client
	client.Budget = fetch.NewBudget(c.Config.MaxRequests)
	s := &collect.Session{Provider: ingest.ProviderRiot, Store: c.Store, Client: &client, Logger: c.Logger, Now: c.Now, Report: report}
	report.KeyType = string(c.Config.KeyType)
	targets, err := c.Store.EnabledTargets(ctx, ingest.ProviderRiot)
	if err != nil {
		return fmt.Errorf("%w: list targets: %w", collect.ErrStore, err)
	}
	report.Targets = len(targets)
	for _, t := range targets {
		if err := c.collectTarget(ctx, s, t); err != nil {
			return err
		}
	}
	if c.Config.Cohort.Enabled {
		return c.collectCohort(ctx, s)
	}
	return nil
}

type routing struct{ platform, region string }

func resolveRouting(cfg TargetConfig) (routing, bool) {
	platform := strings.ToLower(cfg.Platform)
	region, ok := config.PlatformRegion(platform)
	if !ok {
		return routing{}, false
	}
	if cfg.Region != "" {
		if !config.IsRegion(strings.ToLower(cfg.Region)) {
			return routing{}, false
		}
		region = strings.ToLower(cfg.Region)
	}
	return routing{platform: platform, region: region}, true
}

func (c *Collector) collectTarget(ctx context.Context, s *collect.Session, t ingest.Target) error {
	var cfg TargetConfig
	if err := json.Unmarshal(t.Config, &cfg); err != nil {
		s.Fail(ctx, "target", fmt.Errorf("%w: %v", collect.ErrInvalidTarget, err))
		return nil
	}
	rt, ok := resolveRouting(cfg)
	if !ok || !targetKeyRe.MatchString(t.TargetKey) {
		s.Fail(ctx, "target", collect.ErrInvalidTarget)
		return nil
	}
	puuid, err := c.resolvePUUID(ctx, s, t, cfg, rt)
	if err != nil {
		if s.Fail(ctx, "account", err) {
			return err
		}
		return nil
	}

	platform := c.Host(rt.platform)
	esc := url.PathEscape(puuid)
	profile := []collect.Spec{
		{Key: "riot:summoner:" + rt.platform + ":" + puuid, URL: platform + "/lol/summoner/v4/summoners/by-puuid/" + esc, Scope: fetch.Scope{Routing: rt.platform, Method: "summoner-v4.by-puuid"}, TTL: profileTTL},
		{Key: "riot:league:" + rt.platform + ":" + puuid, URL: platform + "/lol/league/v4/entries/by-puuid/" + esc, Scope: fetch.Scope{Routing: rt.platform, Method: "league-v4.entries-by-puuid"}, TTL: profileTTL},
		{Key: "riot:mastery:" + rt.platform + ":" + puuid, URL: platform + "/lol/champion-mastery/v4/champion-masteries/by-puuid/" + esc, Scope: fetch.Scope{Routing: rt.platform, Method: "champion-mastery-v4.by-puuid"}, TTL: masteryTTL},
		{Key: "riot:challenges:" + rt.platform + ":" + puuid, URL: platform + "/lol/challenges/v1/player-data/" + esc, Scope: fetch.Scope{Routing: rt.platform, Method: "challenges-v1.player-data"}, TTL: challengesTTL},
	}
	for _, spec := range profile {
		if _, _, err := s.Fetch(ctx, spec); err != nil && s.Fail(ctx, spec.Scope.Method, err) {
			return err
		}
	}

	keep := append([]string{puuid}, cfg.ConsentedPuuids...)
	queues := cfg.Queues
	if len(queues) == 0 {
		queues = c.Config.Queues
	}
	ids, err := c.matchIDs(ctx, s, rt.region, puuid, queues, c.Config.MatchMax)
	if err != nil {
		if s.Fail(ctx, "match-v5.ids", err) {
			return err
		}
	}
	return c.collectMatches(ctx, s, rt.region, ids, "riot:match:", "riot:timeline:", keep, c.Config.Timelines)
}

// resolvePUUID uses Account-V1 by Riot ID when the target carries one (the Riot ID
// can change, the PUUID cannot), and by PUUID otherwise. The resolved PUUID is kept
// in the target cursor so that a fresh (skipped) account still resolves.
func (c *Collector) resolvePUUID(ctx context.Context, s *collect.Session, t ingest.Target, cfg TargetConfig, rt routing) (string, error) {
	var cur targetCursor
	if _, err := c.Store.Cursor(ctx, ingest.ProviderRiot, "target:"+t.TargetKey, &cur); err != nil {
		return "", fmt.Errorf("%w: read target cursor: %w", collect.ErrStore, err)
	}
	accountHost := c.Host(config.AccountRegion(rt.region))
	spec := collect.Spec{Key: "riot:account:" + t.TargetKey, TTL: accountTTL, Scope: fetch.Scope{Routing: config.AccountRegion(rt.region)}}
	switch {
	case cfg.GameName != "" && cfg.TagLine != "":
		spec.URL = accountHost + "/riot/account/v1/accounts/by-riot-id/" + url.PathEscape(cfg.GameName) + "/" + url.PathEscape(cfg.TagLine)
		spec.Scope.Method = "account-v1.by-riot-id"
	case puuidRe.MatchString(t.TargetKey):
		spec.URL = accountHost + "/riot/account/v1/accounts/by-puuid/" + url.PathEscape(t.TargetKey)
		spec.Scope.Method = "account-v1.by-puuid"
	default:
		return "", collect.ErrInvalidTarget
	}
	outcome, payload, err := s.Fetch(ctx, spec)
	if err != nil {
		return "", err
	}
	if outcome == collect.Inserted || outcome == collect.Unchanged {
		obj, _ := payload.(map[string]any)
		puuid, _ := obj["puuid"].(string)
		if !puuidRe.MatchString(puuid) {
			return "", fmt.Errorf("%w: account without puuid", collect.ErrInvalidTarget)
		}
		if puuid != cur.PUUID {
			cur.PUUID = puuid
			if err := c.Store.PutCursor(ctx, ingest.ProviderRiot, "target:"+t.TargetKey, cur); err != nil {
				return "", fmt.Errorf("%w: write target cursor: %w", collect.ErrStore, err)
			}
		}
	}
	if cur.PUUID == "" {
		return "", fmt.Errorf("%w: puuid not resolved yet", collect.ErrInvalidTarget)
	}
	return cur.PUUID, nil
}

// matchIDs pages Match-V5 ids newest first (count ≤ 100 per page) up to max per queue.
// The list is volatile, so it is not stored: matches are.
func (c *Collector) matchIDs(ctx context.Context, s *collect.Session, region, puuid string, queues []int, maxIDs int) ([]string, error) {
	if len(queues) == 0 {
		queues = []int{-1} // no queue filter
	}
	var ids []string
	for _, q := range queues {
		for start := 0; start < maxIDs; start += 100 {
			count := min(100, maxIDs-start)
			v := url.Values{"start": {strconv.Itoa(start)}, "count": {strconv.Itoa(count)}}
			if q >= 0 {
				v.Set("queue", strconv.Itoa(q))
			}
			u := c.Host(region) + "/lol/match/v5/matches/by-puuid/" + url.PathEscape(puuid) + "/ids?" + v.Encode()
			before := s.Client.Budget.Used()
			resp, err := s.Client.Get(ctx, fetch.Request{URL: u, Scope: fetch.Scope{Routing: region, Method: "match-v5.ids-by-puuid"}})
			s.Report.Requests += s.Client.Budget.Used() - before
			if err != nil {
				return ids, err
			}
			var page []string
			if err := json.Unmarshal(resp.Body, &page); err != nil {
				return ids, fmt.Errorf("%w: %v", ingest.ErrNotJSON, err)
			}
			for _, id := range page {
				if matchIDRe.MatchString(id) && !slices.Contains(ids, id) {
					ids = append(ids, id)
				}
			}
			if len(page) < count {
				break
			}
		}
	}
	return ids, nil
}

// collectMatches stores each match (and timeline) not stored yet. Matches are
// immutable once played, so a stored one is never requested again: this is also
// what lets a run cut by its budget resume on the next run.
func (c *Collector) collectMatches(ctx context.Context, s *collect.Session, region string, ids []string, matchPrefix, timelinePrefix string, keep []string, timelines bool) error {
	for _, id := range ids {
		kinds := []struct{ prefix, suffix, method string }{{matchPrefix, "", "match-v5.by-id"}}
		if timelines {
			kinds = append(kinds, struct{ prefix, suffix, method string }{timelinePrefix, "/timeline", "match-v5.timeline"})
		}
		for _, k := range kinds {
			key := k.prefix + id
			stored, err := c.Store.HasResource(ctx, ingest.ProviderRiot, key)
			if err != nil {
				return fmt.Errorf("%w: %w", collect.ErrStore, err)
			}
			if stored {
				s.Report.Fresh++
				continue
			}
			matchID := id
			_, _, err = s.Fetch(ctx, collect.Spec{
				Key:      key,
				URL:      c.Host(region) + "/lol/match/v5/matches/" + url.PathEscape(id) + k.suffix,
				Scope:    fetch.Scope{Routing: region, Method: k.method},
				TTL:      365 * 24 * time.Hour,
				Minimize: func(v any) any { return MinimizeParticipants(v, matchID, keep) },
			})
			if err != nil && s.Fail(ctx, k.method, err) {
				return err
			}
		}
	}
	return nil
}

// cohortQueues maps League-V4 queue names to Match-V5 queue ids.
var cohortQueues = map[string]int{"RANKED_SOLO_5x5": 420, "RANKED_FLEX_SR": 440}

// collectCohort samples one League-V4 entries page (public ranked ladder data) and
// stores a few recent matches per player, with every participant pseudonymized.
// It is opt-in (RIOT_COHORT_ENABLED), bounded by hard caps, and stored under
// riot:cohort-match:* so normalizers never mistake it for owner data. The entries
// page itself is not stored.
func (c *Collector) collectCohort(ctx context.Context, s *collect.Session) error {
	co := c.Config.Cohort
	region, ok := config.PlatformRegion(co.Platform)
	if !ok {
		return nil
	}
	if c.Config.KeyType != config.KeyProduction && c.Logger != nil {
		c.Logger.WarnContext(ctx, "riot cohort collected with a non-production key: owner-only use, never a public feature", "keyType", c.Config.KeyType)
	}
	u := c.Host(co.Platform) + "/lol/league/v4/entries/" + url.PathEscape(co.Queue) + "/" + url.PathEscape(co.Tier) + "/" + url.PathEscape(co.Division) + "?page=1"
	before := s.Client.Budget.Used()
	resp, err := s.Client.Get(ctx, fetch.Request{URL: u, Scope: fetch.Scope{Routing: co.Platform, Method: "league-v4.entries"}})
	s.Report.Requests += s.Client.Budget.Used() - before
	if err != nil {
		if s.Fail(ctx, "league-v4.entries", err) {
			return err
		}
		return nil
	}
	var entries []struct {
		PUUID string `json:"puuid"`
	}
	if err := json.Unmarshal(resp.Body, &entries); err != nil {
		s.Fail(ctx, "league-v4.entries", fmt.Errorf("%w: %v", ingest.ErrNotJSON, err))
		return nil
	}
	var queues []int
	if q, ok := cohortQueues[co.Queue]; ok {
		queues = []int{q}
	}
	players := 0
	for _, e := range entries {
		if players >= co.MaxPlayers {
			break
		}
		if !puuidRe.MatchString(e.PUUID) {
			continue
		}
		players++
		ids, err := c.matchIDs(ctx, s, region, e.PUUID, queues, co.MatchesPerPlayer)
		if err != nil && s.Fail(ctx, "match-v5.ids", err) {
			return err
		}
		if err := c.collectMatches(ctx, s, region, ids, "riot:cohort-match:", "", nil, false); err != nil {
			return err
		}
	}
	return nil
}

// MinimizeParticipants rewrites a Match-V5 match or timeline: participants whose
// PUUID is not in keep get a per-match pseudonym instead of their PUUID, and lose
// their Riot ID, summoner name, summoner id and profile icon. Game statistics stay,
// so analyses keep working while other players are not identifiable across matches.
func MinimizeParticipants(v any, matchID string, keep []string) any {
	pseudo := func(puuid string) string {
		if puuid == "" || slices.Contains(keep, puuid) {
			return puuid
		}
		sum := sha256.Sum256([]byte(matchID + ":" + puuid))
		return "anon-" + hex.EncodeToString(sum[:10])
	}
	obj, _ := v.(map[string]any)
	if meta, ok := obj["metadata"].(map[string]any); ok {
		if list, ok := meta["participants"].([]any); ok {
			for i, p := range list {
				if s, ok := p.(string); ok {
					list[i] = pseudo(s)
				}
			}
		}
	}
	if info, ok := obj["info"].(map[string]any); ok {
		if list, ok := info["participants"].([]any); ok {
			for _, p := range list {
				part, ok := p.(map[string]any)
				if !ok {
					continue
				}
				puuid, _ := part["puuid"].(string)
				if puuid != "" && slices.Contains(keep, puuid) {
					continue
				}
				if puuid != "" {
					part["puuid"] = pseudo(puuid)
				}
				for _, f := range []string{"riotIdGameName", "riotIdName", "riotIdTagline", "summonerName", "summonerId", "profileIcon"} {
					delete(part, f)
				}
			}
		}
	}
	return v
}
