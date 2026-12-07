package alerts

import (
	"encoding/json"
	"math"
	"os"
	"reflect"
	"testing"
)

// cases.json is generated from the Node library (the oracle); see parity/generate.mjs.
const casesPath = "../../../parity/cases.json"

type parityCases struct {
	BooleanEnv []struct {
		Value    *string `json:"value"`
		Fallback bool    `json:"fallback"`
		Expected bool    `json:"expected"`
	} `json:"booleanEnv"`
	PositiveNumberEnv []struct {
		Value    *string `json:"value"`
		Fallback float64 `json:"fallback"`
		Expected float64 `json:"expected"`
	} `json:"positiveNumberEnv"`
	FiveXx struct {
		WindowMs  float64 `json:"windowMs"`
		Threshold float64 `json:"threshold"`
		Steps     []struct {
			Now        int64   `json:"now"`
			Status     int     `json:"status"`
			Timestamps []int64 `json:"timestamps"`
			Active     bool    `json:"active"`
		} `json:"steps"`
	} `json:"fiveXx"`
	Heartbeat []struct {
		Now          float64         `json:"now"`
		Heartbeat    json.RawMessage `json:"heartbeat"`
		StaleAfterMs float64         `json:"staleAfterMs"`
		Expected     json.RawMessage `json:"expected"`
	} `json:"heartbeat"`
	Disk []struct {
		FreePercent      json.RawMessage `json:"freePercent"`
		ThresholdPercent float64         `json:"thresholdPercent"`
		Expected         json.RawMessage `json:"expected"`
	} `json:"disk"`
	Backup []struct {
		Now            float64         `json:"now"`
		Status         map[string]any  `json:"status"`
		BackupMaxAgeMs float64         `json:"backupMaxAgeMs"`
		VerifyMaxAgeMs float64         `json:"verifyMaxAgeMs"`
		Expected       json.RawMessage `json:"expected"`
	} `json:"backup"`
	ParseBackupStatus []struct {
		Raw      string          `json:"raw"`
		Expected json.RawMessage `json:"expected"`
	} `json:"parseBackupStatus"`
	FormatPercent []struct {
		Value    json.RawMessage `json:"value"`
		Expected string          `json:"expected"`
	} `json:"formatPercent"`
	Payload []struct {
		Status    string               `json:"status"`
		Family    string               `json:"family"`
		Severity  string               `json:"severity"`
		Summary   string               `json:"summary"`
		Timestamp string               `json:"timestamp"`
		Details   [][2]json.RawMessage `json:"details"`
		Expected  json.RawMessage      `json:"expected"`
	} `json:"payload"`
	Headers []struct {
		Raw      string `json:"raw"`
		Expected struct {
			Headers map[string]string `json:"headers"`
			Error   string            `json:"error"`
		} `json:"expected"`
	} `json:"headers"`
}

func loadCases(t *testing.T) parityCases {
	t.Helper()
	raw, err := os.ReadFile(casesPath)
	if err != nil {
		t.Fatalf("read %s: %v", casesPath, err)
	}
	var cases parityCases
	if err := json.Unmarshal(raw, &cases); err != nil {
		t.Fatalf("decode %s: %v", casesPath, err)
	}
	return cases
}

// number decodes a fixture number where non-finite values travel as strings.
func number(t *testing.T, raw json.RawMessage) float64 {
	t.Helper()
	var value any
	if err := json.Unmarshal(raw, &value); err != nil {
		t.Fatalf("decode number %s: %v", raw, err)
	}
	switch v := value.(type) {
	case float64:
		return v
	case string:
		if v == "Infinity" {
			return math.Inf(1)
		}
		return math.NaN()
	default:
		return math.NaN()
	}
}

// sameJSON compares a Go value with fixture JSON as decoded generic values.
func sameJSON(t *testing.T, got any, want json.RawMessage) {
	t.Helper()
	encoded, err := MarshalJSON(got)
	if err != nil {
		t.Fatalf("encode: %v", err)
	}
	var gotValue, wantValue any
	if err := json.Unmarshal([]byte(encoded), &gotValue); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(want, &wantValue); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(gotValue, wantValue) {
		t.Errorf("mismatch\n got: %s\nwant: %s", encoded, want)
	}
}

func deref(value *string) string {
	if value == nil {
		return ""
	}
	return *value
}

func TestParityEnvParsers(t *testing.T) {
	cases := loadCases(t)
	for _, c := range cases.BooleanEnv {
		if got := ParseBooleanEnv(deref(c.Value), c.Fallback); got != c.Expected {
			t.Errorf("ParseBooleanEnv(%q, %v) = %v, want %v", deref(c.Value), c.Fallback, got, c.Expected)
		}
	}
	for _, c := range cases.PositiveNumberEnv {
		if got := ParsePositiveNumberEnv(deref(c.Value), c.Fallback); got != c.Expected {
			t.Errorf("ParsePositiveNumberEnv(%q) = %v, want %v", deref(c.Value), got, c.Expected)
		}
	}
}

func TestParityFiveXxWindow(t *testing.T) {
	cases := loadCases(t).FiveXx
	var timestamps []int64
	for _, step := range cases.Steps {
		timestamps = Register5xxEvent(timestamps, step.Now, cases.WindowMs, step.Status)
		if !reflect.DeepEqual(append([]int64{}, timestamps...), append([]int64{}, step.Timestamps...)) {
			t.Errorf("at %d timestamps = %v, want %v", step.Now, timestamps, step.Timestamps)
		}
		if got := Is5xxBurstActive(timestamps, step.Now, cases.WindowMs, cases.Threshold); got != step.Active {
			t.Errorf("at %d active = %v, want %v", step.Now, got, step.Active)
		}
	}
}

func TestParityEvaluations(t *testing.T) {
	cases := loadCases(t)
	for _, c := range cases.Heartbeat {
		sameJSON(t, EvaluateWorkerHeartbeat(c.Now, number(t, c.Heartbeat), c.StaleAfterMs), c.Expected)
	}
	for _, c := range cases.Disk {
		sameJSON(t, EvaluateDiskFreePercent(number(t, c.FreePercent), c.ThresholdPercent), c.Expected)
	}
	for _, c := range cases.Backup {
		sameJSON(t, EvaluateBackupStatus(c.Now, c.Status, c.BackupMaxAgeMs, c.VerifyMaxAgeMs), c.Expected)
	}
	for _, c := range cases.ParseBackupStatus {
		sameJSON(t, ParseBackupStatus(c.Raw), c.Expected)
	}
	for _, c := range cases.FormatPercent {
		if got := FormatPercent(number(t, c.Value)); got != c.Expected {
			t.Errorf("FormatPercent(%s) = %q, want %q", c.Value, got, c.Expected)
		}
	}
}

func TestParityPayload(t *testing.T) {
	for _, c := range loadCases(t).Payload {
		details := make([]Detail, 0, len(c.Details))
		for _, pair := range c.Details {
			var name string
			if err := json.Unmarshal(pair[0], &name); err != nil {
				t.Fatal(err)
			}
			var value any = pair[1]
			if first := pair[1][0]; first != '{' && first != '[' {
				if err := json.Unmarshal(pair[1], &value); err != nil {
					t.Fatal(err)
				}
			}
			details = append(details, Detail{Name: name, Value: value})
		}
		sameJSON(t, BuildAlertPayload(c.Status, c.Family, c.Severity, c.Summary, c.Timestamp, details), c.Expected)
	}
}

func TestParityHeaders(t *testing.T) {
	for _, c := range loadCases(t).Headers {
		headers, err := ParseHeaderEntries(c.Raw)
		if c.Expected.Error != "" {
			if err == nil || err.Error() != c.Expected.Error {
				t.Errorf("ParseHeaderEntries(%q) error = %v, want %q", c.Raw, err, c.Expected.Error)
			}
			continue
		}
		if err != nil || !reflect.DeepEqual(headers, c.Expected.Headers) {
			t.Errorf("ParseHeaderEntries(%q) = %v, %v; want %v", c.Raw, headers, err, c.Expected.Headers)
		}
	}
}

// The monitor embeds []ProbeResult in alert fields; its encoding must match
// JSON.stringify byte for byte (key order, no HTML escaping).
func TestParityProbeFieldEncoding(t *testing.T) {
	first := loadCases(t).Payload[0]
	var expected struct {
		Embeds []struct {
			Fields []Field `json:"fields"`
		} `json:"embeds"`
	}
	if err := json.Unmarshal(first.Expected, &expected); err != nil {
		t.Fatal(err)
	}
	var want string
	for _, field := range expected.Embeds[0].Fields {
		if field.Name == "probes" {
			want = field.Value
		}
	}
	message := "boom"
	got, ok := formatFieldValue([]ProbeResult{{URL: "http://web:3000/api/x?range=30d&a=<b>", Error: &message}})
	if !ok || got != want {
		t.Errorf("probe field = %s, want %s", got, want)
	}
}
