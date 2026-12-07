// Package alerts holds the pure decision logic of the ops-alerts monitor: environment
// parsing, rolling 5xx windows, health/heartbeat/disk/backup evaluation and the Discord
// payload. It mirrors infra/docker/ops-alerts/monitor-lib.mjs; parity/cases.json is the
// shared contract both implementations are tested against.
package alerts

import (
	"encoding/json"
	"math"
	"math/big"
	"strconv"
	"strings"
	"time"
)

// Defaults shared with the Node monitor.
const (
	Default5xxWindowMs              = 5 * 60 * 1000
	Default5xxThreshold             = 3
	DefaultHealthFailureThreshold   = 2
	DefaultDiskFreePercentThreshold = 10
)

// JSNumber mirrors JavaScript Number(string) for the values this monitor reads:
// surrounding space is ignored, "" is 0, 0x/0o/0b prefixes are integers, and anything
// unparsable is NaN. Callers only distinguish finite from non-finite values.
func JSNumber(raw string) float64 {
	s := strings.TrimSpace(raw)
	if s == "" {
		return 0
	}
	if len(s) > 2 && s[0] == '0' {
		base := map[byte]int{'x': 16, 'X': 16, 'o': 8, 'O': 8, 'b': 2, 'B': 2}[s[1]]
		if base != 0 {
			if v, err := strconv.ParseUint(s[2:], base, 64); err == nil {
				return float64(v)
			}
			return math.NaN()
		}
	}
	v, err := strconv.ParseFloat(s, 64)
	if err != nil {
		return math.NaN()
	}
	return v
}

func isFinite(v float64) bool { return !math.IsNaN(v) && !math.IsInf(v, 0) }

// ParseBooleanEnv accepts 1/true/yes/on and 0/false/no/off; anything else is fallback.
func ParseBooleanEnv(value string, fallback bool) bool {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "1", "true", "yes", "on":
		return true
	case "0", "false", "no", "off":
		return false
	default:
		return fallback
	}
}

// ParsePositiveNumberEnv returns the parsed value when it is finite and positive.
func ParsePositiveNumberEnv(value string, fallback float64) float64 {
	v := JSNumber(value)
	if !isFinite(v) || v <= 0 {
		return fallback
	}
	return v
}

// PruneWindow keeps the timestamps (ms) at most windowMs old.
func PruneWindow(timestamps []int64, now int64, windowMs float64) []int64 {
	kept := make([]int64, 0, len(timestamps))
	for _, t := range timestamps {
		if float64(now-t) <= windowMs {
			kept = append(kept, t)
		}
	}
	return kept
}

// Register5xxEvent prunes the window and records now when statusCode is a 5xx.
func Register5xxEvent(timestamps []int64, now int64, windowMs float64, statusCode int) []int64 {
	pruned := PruneWindow(timestamps, now, windowMs)
	if statusCode >= 500 {
		pruned = append(pruned, now)
	}
	return pruned
}

// Is5xxBurstActive reports whether the window holds at least threshold events.
func Is5xxBurstActive(timestamps []int64, now int64, windowMs, threshold float64) bool {
	return float64(len(PruneWindow(timestamps, now, windowMs))) >= threshold
}

// NextConsecutiveFailures resets on success and counts failures otherwise.
func NextConsecutiveFailures(current int, ok bool) int {
	if ok {
		return 0
	}
	return current + 1
}

// IsHealthcheckAlertActive reports whether failures reached the threshold.
func IsHealthcheckAlertActive(consecutiveFailures int, threshold float64) bool {
	return float64(consecutiveFailures) >= threshold
}

// HeartbeatOutcome is the worker heartbeat verdict; AgeMs is nil when unknown.
type HeartbeatOutcome struct {
	Active bool     `json:"active"`
	Reason string   `json:"reason"`
	AgeMs  *float64 `json:"ageMs"`
}

// EvaluateWorkerHeartbeat flags a missing, invalid or stale heartbeat.
func EvaluateWorkerHeartbeat(nowMs, heartbeatMs, staleAfterMs float64) HeartbeatOutcome {
	if !isFinite(heartbeatMs) {
		return HeartbeatOutcome{Active: true, Reason: "missing_or_invalid_timestamp"}
	}
	age := nowMs - heartbeatMs
	if age > staleAfterMs {
		return HeartbeatOutcome{Active: true, Reason: "stale_heartbeat", AgeMs: &age}
	}
	return HeartbeatOutcome{Active: false, Reason: "healthy", AgeMs: &age}
}

// DiskOutcome is the disk capacity verdict.
type DiskOutcome struct {
	Active bool   `json:"active"`
	Reason string `json:"reason"`
}

// EvaluateDiskFreePercent flags a missing metric or free space at or below threshold.
func EvaluateDiskFreePercent(freePercent, thresholdPercent float64) DiskOutcome {
	if !isFinite(freePercent) {
		return DiskOutcome{Active: true, Reason: "missing_disk_metric"}
	}
	if freePercent <= thresholdPercent {
		return DiskOutcome{Active: true, Reason: "low_disk_free_percent"}
	}
	return DiskOutcome{Active: false, Reason: "healthy"}
}

// BackupOutcome is the backup and restore-verification verdict.
type BackupOutcome struct {
	Active       bool     `json:"active"`
	Reason       string   `json:"reason"`
	BackupAgeMs  *float64 `json:"backupAgeMs"`
	VerifyAgeMs  *float64 `json:"verifyAgeMs"`
	VerifyPassed *bool    `json:"verifyPassed"`
}

// parseJSDate accepts the ISO 8601 forms db-backup writes (Date.parse equivalent for
// those forms); a string without an offset is local time, as in JavaScript.
func parseJSDate(value any) (float64, bool) {
	s, ok := value.(string)
	if !ok {
		return 0, false
	}
	for _, layout := range []string{time.RFC3339Nano, "2006-01-02"} {
		if t, err := time.Parse(layout, s); err == nil {
			return float64(t.UnixMilli()), true
		}
	}
	if t, err := time.ParseInLocation("2006-01-02T15:04:05.999999999", s, time.Local); err == nil {
		return float64(t.UnixMilli()), true
	}
	return 0, false
}

func field(object map[string]any, key string) map[string]any {
	inner, _ := object[key].(map[string]any)
	return inner
}

// EvaluateBackupStatus applies the same precedence as the Node monitor. status is nil
// when the status file is missing or not a JSON object.
func EvaluateBackupStatus(nowMs float64, status map[string]any, backupMaxAgeMs, verifyMaxAgeMs float64) BackupOutcome {
	out := BackupOutcome{}
	backup, verify := field(status, "latestBackup"), field(status, "latestVerify")
	if at, ok := parseJSDate(backup["completedAt"]); ok {
		age := nowMs - at
		out.BackupAgeMs = &age
	}
	if at, ok := parseJSDate(verify["completedAt"]); ok {
		age := nowMs - at
		out.VerifyAgeMs = &age
	}
	if passed, ok := verify["passed"].(bool); ok {
		out.VerifyPassed = &passed
	}
	switch {
	case status == nil:
		out.Reason = "missing_or_invalid_status"
	case out.BackupAgeMs == nil:
		out.Reason = "no_backup_recorded"
	case *out.BackupAgeMs > backupMaxAgeMs:
		out.Reason = "stale_backup"
	case out.VerifyAgeMs == nil:
		out.Reason = "no_restore_verification"
	case out.VerifyPassed != nil && !*out.VerifyPassed:
		out.Reason = "restore_verification_failed"
	case *out.VerifyAgeMs > verifyMaxAgeMs:
		out.Reason = "stale_restore_verification"
	default:
		out.Reason = "healthy"
	}
	out.Active = out.Reason != "healthy"
	return out
}

// ParseBackupStatus returns the decoded JSON object, or nil for anything else.
func ParseBackupStatus(raw string) map[string]any {
	var parsed any
	if err := json.Unmarshal([]byte(raw), &parsed); err != nil {
		return nil
	}
	object, _ := parsed.(map[string]any)
	return object
}

// FormatPercent renders one decimal like JavaScript toFixed(1): rounding is done on
// the exact binary value, and an exact tie goes up (Go's fmt would round to even).
func FormatPercent(value float64) string {
	if !isFinite(value) {
		return "n/a"
	}
	return toFixed1(value) + "%"
}

func toFixed1(value float64) string {
	negative := value < 0
	exact := new(big.Float).SetPrec(0).SetFloat64(math.Abs(value)).Text('f', 1100)
	whole, fraction, _ := strings.Cut(exact, ".")
	tenths := new(big.Int)
	tenths.SetString(whole+fraction[:1], 10)
	if fraction[1] >= '5' {
		// toFixed picks the larger candidate on a tie, so any remainder >= 0.05 rounds up.
		tenths.Add(tenths, big.NewInt(1))
	}
	digits := tenths.String()
	if len(digits) < 2 {
		digits = "0" + digits
	}
	text := digits[:len(digits)-1] + "." + digits[len(digits)-1:]
	if negative && tenths.Sign() != 0 {
		return "-" + text
	}
	return text
}
