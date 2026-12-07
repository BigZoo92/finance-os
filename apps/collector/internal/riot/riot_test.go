package riot

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"finance-os/collector/internal/collect"
	"finance-os/collector/internal/config"
	"finance-os/collector/internal/fetch"
	"finance-os/collector/internal/ingest"
)

const (
	ownerPUUID = "owner-puuid-0000000000000000000000000000000000000000000000000000000000"
	duoPUUID   = "duo-puuid-000000000000000000000000000000000000000000000000000000000000"
	otherPUUID = "other-puuid-0000000000000000000000000000000000000000000000000000000000"
	testKey    = "RGAPI-test-key"
)

// fakeRiot routes on the first path segment, which the test Host sets to the
// routing value, so the tests can assert regional versus platform routing.
type fakeRiot struct {
	mu       sync.Mutex
	calls    []string
	status   int // forced status for every call when non-zero
	matchIDs []string
	ladder   []string
}

func (f *fakeRiot) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	f.calls = append(f.calls, r.URL.Path+"?"+r.URL.RawQuery)
	status := f.status
	f.mu.Unlock()
	if r.Header.Get("X-Riot-Token") != testKey {
		w.WriteHeader(http.StatusUnauthorized)
		return
	}
	if status != 0 {
		w.WriteHeader(status)
		return
	}
	w.Header().Set("X-App-Rate-Limit", "20:1,100:120")
	w.Header().Set("X-App-Rate-Limit-Count", "1:1,1:120")
	routing, path, _ := strings.Cut(strings.TrimPrefix(r.URL.Path, "/"), "/")
	path = "/" + path
	write := func(v any) { _ = json.NewEncoder(w).Encode(v) }
	switch {
	case strings.HasPrefix(path, "/riot/account/v1/accounts/"):
		write(map[string]any{"puuid": ownerPUUID, "gameName": "Owner", "tagLine": "EUW"})
	case strings.HasPrefix(path, "/lol/summoner/v4/"):
		write(map[string]any{"puuid": ownerPUUID, "summonerLevel": 300, "profileIconId": 1})
	case strings.HasPrefix(path, "/lol/league/v4/entries/by-puuid/"):
		write([]any{map[string]any{"queueType": "RANKED_SOLO_5x5", "tier": "GOLD", "rank": "II", "leaguePoints": 42}})
	case strings.HasPrefix(path, "/lol/league/v4/entries/"):
		var out []any
		for _, p := range f.ladder {
			out = append(out, map[string]any{"puuid": p, "tier": "GOLD", "rank": "I"})
		}
		write(out)
	case strings.HasPrefix(path, "/lol/champion-mastery/v4/"):
		write([]any{map[string]any{"championId": 99, "championPoints": 12345}})
	case strings.HasPrefix(path, "/lol/challenges/v1/"):
		write(map[string]any{"totalPoints": map[string]any{"current": 100}})
	case strings.HasSuffix(path, "/ids"):
		write(f.matchIDs)
	case strings.HasSuffix(path, "/timeline"):
		id := strings.TrimSuffix(strings.TrimPrefix(path, "/lol/match/v5/matches/"), "/timeline")
		write(map[string]any{
			"metadata": map[string]any{"matchId": id, "participants": []any{ownerPUUID, otherPUUID}},
			"info":     map[string]any{"frameInterval": 60000, "participants": []any{map[string]any{"participantId": 1, "puuid": ownerPUUID}, map[string]any{"participantId": 2, "puuid": otherPUUID}}},
		})
	case strings.HasPrefix(path, "/lol/match/v5/matches/"):
		id := strings.TrimPrefix(path, "/lol/match/v5/matches/")
		participant := func(puuid, name string) map[string]any {
			return map[string]any{"puuid": puuid, "riotIdGameName": name, "riotIdTagline": "TAG", "summonerName": name, "summonerId": "sid-" + name, "profileIcon": 7, "championName": "Ahri", "kills": 3}
		}
		write(map[string]any{
			"metadata": map[string]any{"matchId": id, "participants": []any{ownerPUUID, duoPUUID, otherPUUID}},
			"info": map[string]any{"gameId": json.Number("7000000000000001"), "queueId": 420, "routing": routing,
				"participants": []any{participant(ownerPUUID, "Owner"), participant(duoPUUID, "Duo"), participant(otherPUUID, "Stranger")}},
		})
	default:
		w.WriteHeader(http.StatusNotFound)
	}
}

func (f *fakeRiot) callsMatching(sub string) int {
	f.mu.Lock()
	defer f.mu.Unlock()
	n := 0
	for _, c := range f.calls {
		if strings.Contains(c, sub) {
			n++
		}
	}
	return n
}

func (f *fakeRiot) reset() {
	f.mu.Lock()
	f.calls = nil
	f.mu.Unlock()
}

var now = time.Date(2026, 12, 7, 9, 0, 0, 0, time.UTC)

func newCollector(t *testing.T, f *fakeRiot, store ingest.Store, cfg config.Riot) *Collector {
	t.Helper()
	srv := httptest.NewServer(f)
	t.Cleanup(srv.Close)
	if cfg.MaxRequests == 0 {
		cfg.MaxRequests = 100
	}
	if cfg.MatchMax == 0 {
		cfg.MatchMax = 100
	}
	return &Collector{
		Host: func(routing string) string { return srv.URL + "/" + routing },
		Client: fetch.Client{
			HTTP:       srv.Client(),
			Header:     http.Header{"X-Riot-Token": {testKey}},
			Limiter:    NewRateLimiter(PersonalKeyLimits),
			MaxRetries: 1,
			Sleep:      func(context.Context, time.Duration) error { return nil },
		},
		Store:  store,
		Now:    func() time.Time { return now },
		Config: cfg,
	}
}

func ownerTarget(platform string) ingest.Target {
	cfg := fmt.Sprintf(`{"gameName":"Owner","tagLine":"EUW","platform":%q,"consentedPuuids":[%q]}`, platform, duoPUUID)
	return ingest.Target{Provider: ingest.ProviderRiot, TargetKey: "riotid:owner#euw", Config: json.RawMessage(cfg)}
}

func runOnce(t *testing.T, c *Collector) (collect.Report, error) {
	t.Helper()
	var r collect.Report
	err := c.Run(context.Background(), &r)
	return r, err
}

func TestOwnerCollectionUsesPlatformAndRegionalRouting(t *testing.T) {
	f := &fakeRiot{matchIDs: []string{"EUW1_2", "EUW1_1"}}
	store := ingest.NewMemoryStore(ownerTarget("euw1"))
	c := newCollector(t, f, store, config.Riot{Timelines: true, Queues: []int{420}, KeyType: config.KeyDevelopment})
	r, err := runOnce(t, c)
	if err != nil {
		t.Fatal(err)
	}
	if r.Inserted != 9 || len(r.Errors) != 0 || r.KeyType != "development" {
		t.Fatalf("report %+v", r)
	}
	for _, want := range []string{
		"/europe/riot/account/v1/accounts/by-riot-id/Owner/EUW",
		"/euw1/lol/summoner/v4/summoners/by-puuid/" + ownerPUUID,
		"/euw1/lol/league/v4/entries/by-puuid/" + ownerPUUID,
		"/euw1/lol/champion-mastery/v4/champion-masteries/by-puuid/" + ownerPUUID,
		"/euw1/lol/challenges/v1/player-data/" + ownerPUUID,
		"/europe/lol/match/v5/matches/by-puuid/" + ownerPUUID + "/ids?count=100&queue=420&start=0",
		"/europe/lol/match/v5/matches/EUW1_1/timeline",
	} {
		if f.callsMatching(want) != 1 {
			t.Errorf("missing call %s in %v", want, f.calls)
		}
	}

	var match ingest.Document
	for _, d := range store.Documents() {
		if d.ResourceKey == "riot:match:EUW1_1" {
			match = d
		}
	}
	body := string(match.Payload)
	if strings.Contains(body, otherPUUID) || strings.Contains(body, "Stranger") || strings.Contains(body, "sid-Stranger") {
		t.Fatalf("other player not minimized: %s", body)
	}
	if !strings.Contains(body, ownerPUUID) || !strings.Contains(body, `"riotIdGameName":"Duo"`) || !strings.Contains(body, "anon-") {
		t.Fatalf("owner or consented duo lost, or no pseudonym: %s", body)
	}
	if !strings.Contains(body, `"gameId":7000000000000001`) {
		t.Fatalf("64-bit game id altered: %s", body)
	}

	f.reset()
	second, err := runOnce(t, c)
	if err != nil {
		t.Fatal(err)
	}
	if second.Requests != 1 || f.callsMatching("/ids") != 1 || second.Inserted != 0 {
		t.Fatalf("second run should only list ids (profile fresh, matches immutable): %+v %v", second, f.calls)
	}
}

func TestSEAPlatformRoutesAccountToAsia(t *testing.T) {
	f := &fakeRiot{matchIDs: []string{"OC1_5"}}
	c := newCollector(t, f, ingest.NewMemoryStore(ownerTarget("oc1")), config.Riot{})
	if _, err := runOnce(t, c); err != nil {
		t.Fatal(err)
	}
	if f.callsMatching("/asia/riot/account/") != 1 || f.callsMatching("/sea/lol/match/v5/matches/OC1_5") != 1 || f.callsMatching("/oc1/lol/summoner/") != 1 {
		t.Fatalf("routing: %v", f.calls)
	}
}

func TestRejectedKeyStopsTheRun(t *testing.T) {
	f := &fakeRiot{status: http.StatusForbidden}
	c := newCollector(t, f, ingest.NewMemoryStore(ownerTarget("euw1"), ownerTarget("na1")), config.Riot{})
	r, err := runOnce(t, c)
	if collect.Code(err) != collect.CodeUnauthorized || len(f.calls) != 1 || r.Errors[collect.CodeUnauthorized] != 1 {
		t.Fatalf("want one call then stop: %v %v", err, f.calls)
	}
}

func TestBudgetCutResumesMatches(t *testing.T) {
	f := &fakeRiot{matchIDs: []string{"EUW1_3", "EUW1_2", "EUW1_1"}}
	store := ingest.NewMemoryStore(ownerTarget("euw1"))
	c := newCollector(t, f, store, config.Riot{MaxRequests: 8, Timelines: true})
	r, err := runOnce(t, c)
	if collect.Code(err) != collect.CodeBudget || !r.BudgetExhausted || r.Requests != 8 {
		t.Fatalf("want a budget stop at 8: %v %+v", err, r)
	}
	c.Config.MaxRequests = 100
	f.reset()
	if _, err := runOnce(t, c); err != nil {
		t.Fatal(err)
	}
	if f.callsMatching("/matches/EUW1_3?") != 0 || f.callsMatching("/matches/EUW1_1?") != 1 {
		t.Fatalf("resume must skip stored matches: %v", f.calls)
	}
}

func TestInvalidTargetsMakeNoRequest(t *testing.T) {
	bad := []string{`{"platform":"evil.example.com","gameName":"a","tagLine":"b"}`, `{"platform":"euw1","region":"mars","gameName":"a","tagLine":"b"}`, `{"platform":"euw1"}`, `not json`}
	var targets []ingest.Target
	for i, cfg := range bad {
		targets = append(targets, ingest.Target{Provider: "riot", TargetKey: fmt.Sprintf("t%d", i), Config: json.RawMessage(cfg)})
	}
	f := &fakeRiot{}
	r, err := runOnce(t, newCollector(t, f, ingest.NewMemoryStore(targets...), config.Riot{}))
	if err != nil || len(f.calls) != 0 || r.Errors[collect.CodeInvalid] != 4 {
		t.Fatalf("got %v %+v %v", err, r, f.calls)
	}
}

func TestCohortIsOffByDefaultAndBoundedWhenOn(t *testing.T) {
	ladder := []string{otherPUUID, duoPUUID, strings.Repeat("x", 60)}
	f := &fakeRiot{matchIDs: []string{"EUW1_9"}, ladder: ladder}
	store := ingest.NewMemoryStore()
	c := newCollector(t, f, store, config.Riot{})
	if _, err := runOnce(t, c); err != nil || len(f.calls) != 0 {
		t.Fatalf("cohort must be off by default: %v %v", err, f.calls)
	}
	c.Config.Cohort = config.Cohort{Enabled: true, Platform: "euw1", Queue: "RANKED_SOLO_5x5", Tier: "GOLD", Division: "I", MaxPlayers: 2, MatchesPerPlayer: 3}
	if _, err := runOnce(t, c); err != nil {
		t.Fatal(err)
	}
	if f.callsMatching("/euw1/lol/league/v4/entries/RANKED_SOLO_5x5/GOLD/I") != 1 || f.callsMatching("/ids?count=3&queue=420") != 2 {
		t.Fatalf("cohort calls: %v", f.calls)
	}
	docs := store.Documents()
	if len(docs) != 1 || docs[0].ResourceKey != "riot:cohort-match:EUW1_9" {
		t.Fatalf("cohort documents: %+v", docs)
	}
	for _, p := range []string{ownerPUUID, otherPUUID, duoPUUID, "Owner", "Duo"} {
		if strings.Contains(string(docs[0].Payload), p) {
			t.Fatalf("cohort match keeps identifier %q", p)
		}
	}
}

func TestPseudonymsAreStablePerMatchOnly(t *testing.T) {
	doc := func() any {
		return map[string]any{"metadata": map[string]any{"participants": []any{otherPUUID}}}
	}
	a := MinimizeParticipants(doc(), "EUW1_1", nil).(map[string]any)["metadata"].(map[string]any)["participants"].([]any)[0]
	b := MinimizeParticipants(doc(), "EUW1_1", nil).(map[string]any)["metadata"].(map[string]any)["participants"].([]any)[0]
	c := MinimizeParticipants(doc(), "EUW1_2", nil).(map[string]any)["metadata"].(map[string]any)["participants"].([]any)[0]
	if a != b || a == c {
		t.Fatalf("pseudonyms: %v %v %v", a, b, c)
	}
}

// TestSharedTargetFixturesResolve parses contracts/fixtures/ingest-target with the
// production config type and routing rules.
func TestSharedTargetFixturesResolve(t *testing.T) {
	want := map[string]routing{
		"riot-riot-id.json": {platform: "euw1", region: "europe"},
		"riot-puuid.json":   {platform: "oc1", region: "sea"},
	}
	for file, wantRT := range want {
		raw, err := os.ReadFile(filepath.Join("../../../../contracts/fixtures/ingest-target", file))
		if err != nil {
			t.Fatal(err)
		}
		var row struct {
			TargetKey string          `json:"target_key"`
			Config    json.RawMessage `json:"config"`
		}
		if err := json.Unmarshal(raw, &row); err != nil {
			t.Fatal(err)
		}
		var cfg TargetConfig
		if err := json.Unmarshal(row.Config, &cfg); err != nil {
			t.Fatalf("%s: %v", file, err)
		}
		rt, ok := resolveRouting(cfg)
		if !ok || rt != wantRT || !targetKeyRe.MatchString(row.TargetKey) {
			t.Errorf("%s: routing %+v ok=%v", file, rt, ok)
		}
	}
}
