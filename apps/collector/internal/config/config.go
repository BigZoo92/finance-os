// Package config reads the collector environment. Secrets (DATABASE_URL,
// RIOT_API_KEY) are held as Secret values, which print and log as "[redacted]".
package config

import (
	"errors"
	"fmt"
	"log/slog"
	"strconv"
	"strings"
	"time"
)

// Secret is a credential. It formats and logs as "[redacted]"; Reveal returns the value.
type Secret string

func (s Secret) String() string       { return "[redacted]" }
func (s Secret) GoString() string     { return "[redacted]" }
func (s Secret) LogValue() slog.Value { return slog.StringValue("[redacted]") }
func (s Secret) Reveal() string       { return string(s) }

// LookupEnv matches os.LookupEnv.
type LookupEnv func(string) (string, bool)

// KeyType is the Riot API key category (https://developer.riotgames.com/docs/portal#product-registration).
type KeyType string

const (
	KeyDevelopment KeyType = "development"
	KeyPersonal    KeyType = "personal"
	KeyProduction  KeyType = "production"
)

type Chesscom struct {
	Enabled     bool   // kill switch, COLLECTOR_CHESSCOM_ENABLED
	Contact     string // CHESSCOM_CONTACT, required: identifies us in the User-Agent
	Interval    time.Duration
	MaxRequests int
	MinGap      time.Duration // pause between two serial requests
}

type Riot struct {
	Enabled     bool
	APIKey      Secret // RIOT_API_KEY
	KeyType     KeyType
	Interval    time.Duration
	MaxRequests int
	MatchMax    int   // newest match ids considered per target and queue
	Queues      []int // empty: every queue
	Timelines   bool
	Cohort      Cohort
}

// Cohort is the opt-in, bounded sample of ranked players used for meta features.
type Cohort struct {
	Enabled          bool
	Platform         string
	Queue            string
	Tier             string
	Division         string
	MaxPlayers       int
	MatchesPerPlayer int
}

type DDragon struct {
	Enabled  bool
	Interval time.Duration
	Locales  []string
	Versions int
}

type Config struct {
	Enabled     bool // global kill switch, COLLECTOR_ENABLED (default false)
	DatabaseURL Secret
	HTTPAddr    string
	LogLevel    string
	HTTPTimeout time.Duration
	MaxBody     int64
	Chesscom    Chesscom
	Riot        Riot
	DDragon     DDragon
}

// Hard caps that configuration cannot exceed.
const (
	maxCohortPlayers  = 50
	maxCohortMatches  = 20
	maxMatchHistory   = 1000
	maxRequestsPerRun = 10000
)

// Load parses and validates the environment. Missing provider settings are not
// errors: the provider is reported as unconfigured and stays idle.
func Load(lookup LookupEnv) (Config, error) {
	p := parser{lookup: lookup}
	c := Config{
		Enabled:     p.bool("COLLECTOR_ENABLED", false),
		DatabaseURL: Secret(p.str("DATABASE_URL", "")),
		HTTPAddr:    p.str("COLLECTOR_HTTP_ADDR", ":8090"),
		LogLevel:    strings.ToLower(p.str("COLLECTOR_LOG_LEVEL", "info")),
		HTTPTimeout: p.duration("COLLECTOR_HTTP_TIMEOUT", 30*time.Second),
		MaxBody:     int64(p.intRange("COLLECTOR_MAX_BODY_BYTES", 32<<20, 1<<10, 256<<20)),
		Chesscom: Chesscom{
			Enabled:     p.bool("COLLECTOR_CHESSCOM_ENABLED", true),
			Contact:     p.str("CHESSCOM_CONTACT", ""),
			Interval:    p.duration("COLLECTOR_CHESSCOM_INTERVAL", 24*time.Hour),
			MaxRequests: p.intRange("COLLECTOR_CHESSCOM_MAX_REQUESTS", 500, 1, maxRequestsPerRun),
			MinGap:      p.duration("COLLECTOR_CHESSCOM_MIN_GAP", 250*time.Millisecond),
		},
		Riot: Riot{
			Enabled:     p.bool("COLLECTOR_RIOT_ENABLED", true),
			APIKey:      Secret(p.str("RIOT_API_KEY", "")),
			KeyType:     KeyType(strings.ToLower(p.str("RIOT_API_KEY_TYPE", string(KeyDevelopment)))),
			Interval:    p.duration("COLLECTOR_RIOT_INTERVAL", 6*time.Hour),
			MaxRequests: p.intRange("COLLECTOR_RIOT_MAX_REQUESTS", 250, 1, maxRequestsPerRun),
			MatchMax:    p.intRange("RIOT_MATCH_HISTORY_MAX", 100, 1, maxMatchHistory),
			Queues:      p.ints("RIOT_MATCH_QUEUES"),
			Timelines:   p.bool("RIOT_COLLECT_TIMELINES", true),
			Cohort: Cohort{
				Enabled:          p.bool("RIOT_COHORT_ENABLED", false),
				Platform:         strings.ToLower(p.str("RIOT_COHORT_PLATFORM", "")),
				Queue:            p.str("RIOT_COHORT_QUEUE", "RANKED_SOLO_5x5"),
				Tier:             strings.ToUpper(p.str("RIOT_COHORT_TIER", "")),
				Division:         strings.ToUpper(p.str("RIOT_COHORT_DIVISION", "I")),
				MaxPlayers:       p.intRange("RIOT_COHORT_MAX_PLAYERS", 10, 1, maxCohortPlayers),
				MatchesPerPlayer: p.intRange("RIOT_COHORT_MATCHES_PER_PLAYER", 5, 1, maxCohortMatches),
			},
		},
		DDragon: DDragon{
			Enabled:  p.bool("COLLECTOR_DDRAGON_ENABLED", true),
			Interval: p.duration("COLLECTOR_DDRAGON_INTERVAL", 24*time.Hour),
			Locales:  p.list("DDRAGON_LOCALES", []string{"fr_FR", "en_US"}),
			Versions: p.intRange("DDRAGON_VERSIONS", 1, 1, 5),
		},
	}
	switch c.Riot.KeyType {
	case KeyDevelopment, KeyPersonal, KeyProduction:
	default:
		p.fail("RIOT_API_KEY_TYPE", "must be development, personal or production")
	}
	for _, l := range c.DDragon.Locales {
		if !isLocale(l) {
			p.fail("DDRAGON_LOCALES", "locales look like fr_FR")
		}
	}
	if c.Riot.Cohort.Enabled {
		if _, ok := PlatformRegion(c.Riot.Cohort.Platform); !ok {
			p.fail("RIOT_COHORT_PLATFORM", "must be a Riot platform routing value such as euw1")
		}
		if !isUpperWord(c.Riot.Cohort.Tier) || !isUpperWord(c.Riot.Cohort.Division) || !isQueueName(c.Riot.Cohort.Queue) {
			p.fail("RIOT_COHORT_TIER", "cohort queue, tier and division must be Riot league identifiers")
		}
	}
	for _, d := range []time.Duration{c.Chesscom.Interval, c.Riot.Interval, c.DDragon.Interval} {
		if d < time.Minute {
			p.fail("COLLECTOR_*_INTERVAL", "intervals must be at least 1m")
		}
	}
	if len(p.errs) > 0 {
		return Config{}, errors.Join(p.errs...)
	}
	return c, nil
}

// ProviderState is the readiness of one provider derived from configuration.
type ProviderState string

const (
	StateReady        ProviderState = "ready"
	StateDisabled     ProviderState = "disabled"     // a kill switch is off
	StateUnconfigured ProviderState = "unconfigured" // a required setting is missing
)

// ChesscomState, RiotState and DDragonState explain why a provider runs or idles.
func (c Config) ChesscomState() (ProviderState, string) {
	return c.state(c.Chesscom.Enabled, c.Chesscom.Contact != "", "CHESSCOM_CONTACT is not set")
}

func (c Config) RiotState() (ProviderState, string) {
	return c.state(c.Riot.Enabled, c.Riot.APIKey != "", "RIOT_API_KEY is not set")
}

func (c Config) DDragonState() (ProviderState, string) {
	return c.state(c.DDragon.Enabled, true, "")
}

func (c Config) state(providerEnabled, configured bool, missing string) (ProviderState, string) {
	switch {
	case !c.Enabled:
		return StateDisabled, "COLLECTOR_ENABLED is false"
	case !providerEnabled:
		return StateDisabled, "provider kill switch is off"
	case c.DatabaseURL == "":
		return StateUnconfigured, "DATABASE_URL is not set"
	case !configured:
		return StateUnconfigured, missing
	default:
		return StateReady, ""
	}
}

// PlatformRegion maps a League platform routing value to its regional routing value
// (Match-V5). The account cluster is derived by AccountRegion.
func PlatformRegion(platform string) (string, bool) {
	r, ok := platformRegions[platform]
	return r, ok
}

// AccountRegion is the Account-V1 cluster for a regional value: Account-V1 is served
// by americas, asia and europe only, so SEA platforms use asia.
func AccountRegion(region string) string {
	if region == "sea" {
		return "asia"
	}
	return region
}

// IsRegion reports a valid regional routing value.
func IsRegion(r string) bool {
	return r == "americas" || r == "asia" || r == "europe" || r == "sea"
}

var platformRegions = map[string]string{
	"na1": "americas", "br1": "americas", "la1": "americas", "la2": "americas",
	"kr": "asia", "jp1": "asia",
	"euw1": "europe", "eun1": "europe", "tr1": "europe", "ru": "europe", "me1": "europe",
	"oc1": "sea", "ph2": "sea", "sg2": "sea", "th2": "sea", "tw2": "sea", "vn2": "sea",
}

type parser struct {
	lookup LookupEnv
	errs   []error
}

func (p *parser) fail(name, why string) { p.errs = append(p.errs, fmt.Errorf("%s: %s", name, why)) }

func (p *parser) str(name, def string) string {
	if v, ok := p.lookup(name); ok && strings.TrimSpace(v) != "" {
		return strings.TrimSpace(v)
	}
	return def
}

func (p *parser) bool(name string, def bool) bool {
	v := p.str(name, "")
	if v == "" {
		return def
	}
	b, err := strconv.ParseBool(v)
	if err != nil {
		p.fail(name, "must be true or false")
		return def
	}
	return b
}

func (p *parser) intRange(name string, def, lo, hi int) int {
	v := p.str(name, "")
	if v == "" {
		return def
	}
	n, err := strconv.Atoi(v)
	if err != nil || n < lo || n > hi {
		p.fail(name, fmt.Sprintf("must be an integer between %d and %d", lo, hi))
		return def
	}
	return n
}

func (p *parser) duration(name string, def time.Duration) time.Duration {
	v := p.str(name, "")
	if v == "" {
		return def
	}
	d, err := time.ParseDuration(v)
	if err != nil || d < 0 {
		p.fail(name, "must be a Go duration such as 30s or 24h")
		return def
	}
	return d
}

func (p *parser) list(name string, def []string) []string {
	v := p.str(name, "")
	if v == "" {
		return def
	}
	var out []string
	for item := range strings.SplitSeq(v, ",") {
		if item = strings.TrimSpace(item); item != "" {
			out = append(out, item)
		}
	}
	return out
}

func (p *parser) ints(name string) []int {
	var out []int
	for _, item := range p.list(name, nil) {
		n, err := strconv.Atoi(item)
		if err != nil || n < 0 {
			p.fail(name, "must be a comma-separated list of queue ids")
			return nil
		}
		out = append(out, n)
	}
	return out
}

func isLocale(s string) bool {
	return len(s) == 5 && s[2] == '_' && isLower(s[:2]) && isUpper(s[3:])
}

func isLower(s string) bool { return strings.Trim(s, "abcdefghijklmnopqrstuvwxyz") == "" }
func isUpper(s string) bool { return strings.Trim(s, "ABCDEFGHIJKLMNOPQRSTUVWXYZ") == "" }

func isUpperWord(s string) bool { return s != "" && len(s) <= 16 && isUpper(s) }

func isQueueName(s string) bool {
	return s != "" && len(s) <= 32 && strings.Trim(s, "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_x") == ""
}
