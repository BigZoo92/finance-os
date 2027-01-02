package config

import (
	"bytes"
	"fmt"
	"log/slog"
	"strings"
	"testing"
	"time"
)

func env(kv ...string) LookupEnv {
	m := map[string]string{}
	for i := 0; i+1 < len(kv); i += 2 {
		m[kv[i]] = kv[i+1]
	}
	return func(k string) (string, bool) { v, ok := m[k]; return v, ok }
}

func TestDefaultsAreIdleAndSafe(t *testing.T) {
	c, err := Load(env())
	if err != nil {
		t.Fatal(err)
	}
	for name, state := range map[string]func() (ProviderState, string){
		"chesscom": c.ChesscomState, "riot": c.RiotState, "ddragon": c.DDragonState,
	} {
		if s, _ := state(); s != StateDisabled {
			t.Errorf("%s: default state %s, want disabled", name, s)
		}
	}
	if c.Riot.Cohort.Enabled || c.Riot.KeyType != KeyDevelopment || c.HTTPAddr != ":8090" {
		t.Fatalf("unsafe defaults: %+v", c.Riot)
	}
	if c.Chesscom.Interval != 24*time.Hour || c.Chesscom.MaxRequests != 500 {
		t.Fatalf("chess cadence defaults changed: %+v", c.Chesscom)
	}
}

func TestProviderStates(t *testing.T) {
	cases := []struct {
		name string
		env  LookupEnv
		want map[string]ProviderState
	}{
		{"enabled without database", env("COLLECTOR_ENABLED", "true"),
			map[string]ProviderState{"chesscom": StateUnconfigured, "riot": StateUnconfigured, "ddragon": StateUnconfigured}},
		{"database only: ddragon needs no key", env("COLLECTOR_ENABLED", "true", "DATABASE_URL", "postgres://x"),
			map[string]ProviderState{"chesscom": StateUnconfigured, "riot": StateUnconfigured, "ddragon": StateReady}},
		{"fully configured", env("COLLECTOR_ENABLED", "true", "DATABASE_URL", "postgres://x", "CHESSCOM_CONTACT", "ops@example.invalid", "RIOT_API_KEY", "RGAPI-x"),
			map[string]ProviderState{"chesscom": StateReady, "riot": StateReady, "ddragon": StateReady}},
		{"per-provider kill switch", env("COLLECTOR_ENABLED", "true", "DATABASE_URL", "postgres://x", "RIOT_API_KEY", "RGAPI-x", "COLLECTOR_RIOT_ENABLED", "false"),
			map[string]ProviderState{"chesscom": StateUnconfigured, "riot": StateDisabled, "ddragon": StateReady}},
		{"global kill switch wins", env("COLLECTOR_ENABLED", "false", "DATABASE_URL", "postgres://x", "RIOT_API_KEY", "RGAPI-x"),
			map[string]ProviderState{"chesscom": StateDisabled, "riot": StateDisabled, "ddragon": StateDisabled}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			c, err := Load(tc.env)
			if err != nil {
				t.Fatal(err)
			}
			got := map[string]ProviderState{}
			got["chesscom"], _ = c.ChesscomState()
			got["riot"], _ = c.RiotState()
			got["ddragon"], _ = c.DDragonState()
			for k, v := range tc.want {
				if got[k] != v {
					t.Errorf("%s = %s, want %s", k, got[k], v)
				}
			}
		})
	}
}

func TestInvalidValuesAreRejected(t *testing.T) {
	cases := map[string]LookupEnv{
		"bool":         env("COLLECTOR_ENABLED", "yes please"),
		"key type":     env("RIOT_API_KEY_TYPE", "admin"),
		"budget cap":   env("COLLECTOR_RIOT_MAX_REQUESTS", "999999"),
		"cohort cap":   env("RIOT_COHORT_MAX_PLAYERS", "500"),
		"cohort place": env("RIOT_COHORT_ENABLED", "true", "RIOT_COHORT_PLATFORM", "evil.example.com", "RIOT_COHORT_TIER", "GOLD"),
		"cohort tier":  env("RIOT_COHORT_ENABLED", "true", "RIOT_COHORT_PLATFORM", "euw1", "RIOT_COHORT_TIER", "../x"),
		"interval":     env("COLLECTOR_RIOT_INTERVAL", "5s"),
		"locale":       env("DDRAGON_LOCALES", "fr_FR,../../etc"),
		"queues":       env("RIOT_MATCH_QUEUES", "420,abc"),
	}
	for name, e := range cases {
		if _, err := Load(e); err == nil {
			t.Errorf("%s: want an error", name)
		}
	}
}

func TestSecretsNeverFormatOrLog(t *testing.T) {
	c, err := Load(env("DATABASE_URL", "postgres://user:pw@db/x", "RIOT_API_KEY", "RGAPI-live-secret"))
	if err != nil {
		t.Fatal(err)
	}
	var logs bytes.Buffer
	slog.New(slog.NewJSONHandler(&logs, nil)).Info("config", "riotKey", c.Riot.APIKey, "db", c.DatabaseURL)
	printed := fmt.Sprintf("%v %+v %#v %s", c, c, c, logs.String())
	if strings.Contains(printed, "RGAPI-live") || strings.Contains(printed, "pw@db") {
		t.Fatalf("secret leaked: %s", printed)
	}
	if c.Riot.APIKey.Reveal() != "RGAPI-live-secret" {
		t.Fatal("Reveal must return the value")
	}
}

func TestRouting(t *testing.T) {
	cases := []struct{ platform, region, account string }{
		{"euw1", "europe", "europe"}, {"na1", "americas", "americas"},
		{"kr", "asia", "asia"}, {"oc1", "sea", "asia"}, {"vn2", "sea", "asia"},
	}
	for _, tc := range cases {
		r, ok := PlatformRegion(tc.platform)
		if !ok || r != tc.region || AccountRegion(r) != tc.account {
			t.Errorf("%s -> %s/%s", tc.platform, r, AccountRegion(r))
		}
	}
	if _, ok := PlatformRegion("evil.example.com"); ok {
		t.Error("unknown platform accepted")
	}
}
