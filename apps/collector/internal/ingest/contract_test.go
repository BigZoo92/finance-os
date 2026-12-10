package ingest

import (
	"bytes"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"
	"unicode/utf8"
)

// Shared contracts live at the repository root (docs/bigzoo-os/contract.md §7).
const contractsDir = "../../../../contracts"

var update = flag.Bool("update", false, "rewrite content_sha256 in the raw-document fixtures")

func readJSON(t *testing.T, path string) any {
	t.Helper()
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	v, err := Decode(raw)
	if err != nil {
		t.Fatalf("%s: %v", path, err)
	}
	return v
}

func fixtures(t *testing.T, name string) map[string]any {
	t.Helper()
	files, err := filepath.Glob(filepath.Join(contractsDir, "fixtures", name, "*.json"))
	if err != nil || len(files) == 0 {
		t.Fatalf("no fixtures for %s: %v", name, err)
	}
	out := map[string]any{}
	for _, f := range files {
		out[f] = readJSON(t, f)
	}
	return out
}

func invalidCases(t *testing.T, name string) []map[string]any {
	t.Helper()
	list, _ := readJSON(t, filepath.Join(contractsDir, "fixtures", name, "invalid", "cases.json")).([]any)
	var out []map[string]any
	for _, c := range list {
		out = append(out, c.(map[string]any))
	}
	if len(out) == 0 {
		t.Fatalf("no invalid cases for %s", name)
	}
	return out
}

func TestRawDocumentContract(t *testing.T) {
	schema := readJSON(t, filepath.Join(contractsDir, "ingest-raw-document.schema.json")).(map[string]any)
	for path, doc := range fixtures(t, "ingest-raw-document") {
		if errs := validate(schema, doc, "$"); len(errs) > 0 {
			t.Errorf("%s: %v", path, errs)
		}
		obj := doc.(map[string]any)
		_, sum, err := Canonical(obj["payload"])
		if err != nil {
			t.Fatal(err)
		}
		if obj["content_sha256"] != sum {
			if *update {
				raw, _ := os.ReadFile(path)
				raw = bytes.Replace(raw, []byte(`"content_sha256": "`+obj["content_sha256"].(string)+`"`), []byte(`"content_sha256": "`+sum+`"`), 1)
				if err := os.WriteFile(path, raw, 0o644); err != nil {
					t.Fatal(err)
				}
				continue
			}
			t.Errorf("%s: content_sha256 %v is not the canonical hash %s (go test -run Contract ./internal/ingest -update)", path, obj["content_sha256"], sum)
		}
	}
	for _, c := range invalidCases(t, "ingest-raw-document") {
		if errs := validate(schema, c["value"], "$"); len(errs) == 0 {
			t.Errorf("invalid case accepted: %s", c["case"])
		}
	}
}

func TestTargetContract(t *testing.T) {
	schema := readJSON(t, filepath.Join(contractsDir, "ingest-target.schema.json")).(map[string]any)
	for path, doc := range fixtures(t, "ingest-target") {
		if errs := validate(schema, doc, "$"); len(errs) > 0 {
			t.Errorf("%s: %v", path, errs)
		}
	}
	for _, c := range invalidCases(t, "ingest-target") {
		if errs := validate(schema, c["value"], "$"); len(errs) == 0 {
			t.Errorf("invalid case accepted: %s", c["case"])
		}
	}
}

// TestCollectorOutputMatchesContract checks rows as the collector builds them.
func TestCollectorOutputMatchesContract(t *testing.T) {
	schema := readJSON(t, filepath.Join(contractsDir, "ingest-raw-document.schema.json")).(map[string]any)
	puuid := strings.Repeat("a", 78)
	keys := map[string]string{
		"chesscom:profile:magnus_c":           ProviderChesscom,
		"chesscom:archive:magnus_c:2026-11":   ProviderChesscom,
		"riot:account:owner-main":             ProviderRiot,
		"riot:league:euw1:" + puuid:           ProviderRiot,
		"riot:timeline:EUW1_7000000001":       ProviderRiot,
		"riot:cohort-match:KR_123":            ProviderRiot,
		"ddragon:versions":                    ProviderDDragon,
		"ddragon:runesReforged:16.24.1:fr_FR": ProviderDDragon,
	}
	payload, _ := Decode([]byte(`{"big":9007199254740993,"html":"<b>&</b>"}`))
	for key, provider := range keys {
		doc, err := NewDocument(provider, key, time.Date(2026, 12, 7, 7, 0, 0, 0, time.FixedZone("CET", 3600)), 200, "", `W/"x"`, payload)
		if err != nil {
			t.Fatal(err)
		}
		row, err := Decode(rowJSON(t, doc, 12))
		if err != nil {
			t.Fatal(err)
		}
		if errs := validate(schema, row, "$"); len(errs) > 0 {
			t.Errorf("%s: %v", key, errs)
		}
	}
}

func TestCanonicalEncoding(t *testing.T) {
	v, err := Decode([]byte(` { "b": [3, 1.50, 9007199254740993], "a": "<&>", "c": {"z": null, "y": true} } `))
	if err != nil {
		t.Fatal(err)
	}
	got, sum, err := Canonical(v)
	if err != nil {
		t.Fatal(err)
	}
	want := `{"a":"<&>","b":[3,1.50,9007199254740993],"c":{"y":true,"z":null}}`
	if string(got) != want {
		t.Fatalf("canonical form\n got %s\nwant %s", got, want)
	}
	// Independent reference: printf '%s' "$want" | shasum -a 256
	if sum != "1b05c50a62e84cb356a1833c26017d6c07bc2f0014282e779c7c94af8983d280" {
		t.Fatalf("hash %s", sum)
	}
	if _, err := Decode([]byte(`{"a":1} {"b":2}`)); err == nil {
		t.Fatal("trailing data accepted")
	}
}

func TestMemoryStoreIdempotency(t *testing.T) {
	s := NewMemoryStore()
	doc, _ := NewDocument(ProviderDDragon, "ddragon:versions", time.Now(), 200, "", "", []any{"1.0.0"})
	other, _ := NewDocument(ProviderDDragon, "ddragon:versions", time.Now(), 200, "", "", []any{"1.0.1"})
	for i, tc := range []struct {
		doc  Document
		want bool
	}{{doc, true}, {doc, false}, {other, true}} {
		got, err := s.InsertDocument(t.Context(), tc.doc)
		if err != nil || got != tc.want {
			t.Fatalf("insert %d: %v %v", i, got, err)
		}
	}
}

func rowJSON(t *testing.T, d Document, id int64) []byte {
	t.Helper()
	nullable := func(s string) any {
		if s == "" {
			return nil
		}
		return s
	}
	row := map[string]any{
		"id": strconv.FormatInt(id, 10), "provider": d.Provider, "resource_key": d.ResourceKey,
		"fetched_at": d.FetchedAt.Format(time.RFC3339Nano), "http_status": d.HTTPStatus,
		"etag": nullable(d.ETag), "last_modified": nullable(d.LastModified),
		"content_sha256": d.ContentSHA256, "payload": json.RawMessage(d.Payload),
		"schema_version": d.SchemaVersion, "processed_at": nil,
	}
	raw, err := json.Marshal(row)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

// validate implements the JSON Schema 2020-12 keywords the contracts use. An
// unsupported keyword fails loudly, so the subset can never pass silently.
func validate(schema map[string]any, v any, at string) []string {
	var errs []string
	fail := func(format string, args ...any) { errs = append(errs, at+": "+fmt.Sprintf(format, args...)) }
	for kw, arg := range schema {
		switch kw {
		case "$schema", "$id", "title", "description":
		case "type":
			types := []string{}
			switch a := arg.(type) {
			case string:
				types = append(types, a)
			case []any:
				for _, x := range a {
					types = append(types, x.(string))
				}
			}
			if !slices.ContainsFunc(types, func(ty string) bool { return hasType(v, ty) }) {
				fail("type %v", types)
			}
		case "enum":
			if !slices.ContainsFunc(arg.([]any), func(x any) bool { return equal(x, v) }) {
				fail("not in enum")
			}
		case "const":
			if !equal(arg, v) {
				fail("not const %v", arg)
			}
		case "pattern":
			if s, ok := v.(string); ok && !regexp.MustCompile(arg.(string)).MatchString(s) {
				fail("pattern %s", arg)
			}
		case "format":
			if s, ok := v.(string); ok && arg == "date-time" {
				if _, err := time.Parse(time.RFC3339Nano, s); err != nil {
					fail("not a date-time")
				}
			} else if arg != "date-time" {
				fail("unsupported format %v", arg)
			}
		case "minLength", "maxLength":
			if s, ok := v.(string); ok {
				n, lim := utf8.RuneCountInString(s), num(arg)
				if (kw == "minLength" && float64(n) < lim) || (kw == "maxLength" && float64(n) > lim) {
					fail("%s %v", kw, lim)
				}
			}
		case "minimum", "maximum":
			if n, ok := v.(json.Number); ok {
				f, _ := n.Float64()
				if (kw == "minimum" && f < num(arg)) || (kw == "maximum" && f > num(arg)) {
					fail("%s %v", kw, arg)
				}
			}
		case "required":
			if obj, ok := v.(map[string]any); ok {
				for _, k := range arg.([]any) {
					if _, ok := obj[k.(string)]; !ok {
						fail("missing %s", k)
					}
				}
			}
		case "dependentRequired":
			if obj, ok := v.(map[string]any); ok {
				for k, deps := range arg.(map[string]any) {
					if _, ok := obj[k]; !ok {
						continue
					}
					for _, d := range deps.([]any) {
						if _, ok := obj[d.(string)]; !ok {
							fail("%s requires %s", k, d)
						}
					}
				}
			}
		case "properties":
			if obj, ok := v.(map[string]any); ok {
				for k, sub := range arg.(map[string]any) {
					if val, ok := obj[k]; ok {
						errs = append(errs, validate(sub.(map[string]any), val, at+"."+k)...)
					}
				}
			}
		case "additionalProperties":
			if arg != false {
				fail("only additionalProperties: false is supported")
			}
			props, _ := schema["properties"].(map[string]any)
			if obj, ok := v.(map[string]any); ok {
				for k := range obj {
					if _, declared := props[k]; !declared {
						fail("unexpected property %s", k)
					}
				}
			}
		case "items":
			if list, ok := v.([]any); ok {
				for i, item := range list {
					errs = append(errs, validate(arg.(map[string]any), item, fmt.Sprintf("%s[%d]", at, i))...)
				}
			}
		case "maxItems":
			if list, ok := v.([]any); ok && float64(len(list)) > num(arg) {
				fail("maxItems %v", arg)
			}
		case "oneOf":
			matches := 0
			for _, sub := range arg.([]any) {
				if len(validate(sub.(map[string]any), v, at)) == 0 {
					matches++
				}
			}
			if matches != 1 {
				fail("oneOf matched %d branches", matches)
			}
		default:
			fail("unsupported keyword %s", kw)
		}
	}
	return errs
}

func hasType(v any, ty string) bool {
	switch ty {
	case "null":
		return v == nil
	case "string":
		_, ok := v.(string)
		return ok
	case "boolean":
		_, ok := v.(bool)
		return ok
	case "object":
		_, ok := v.(map[string]any)
		return ok
	case "array":
		_, ok := v.([]any)
		return ok
	case "integer":
		n, ok := v.(json.Number)
		return ok && !strings.ContainsAny(n.String(), ".eE")
	case "number":
		_, ok := v.(json.Number)
		return ok
	}
	return false
}

func num(v any) float64 {
	f, _ := v.(json.Number).Float64()
	return f
}

func equal(a, b any) bool {
	x, _ := json.Marshal(a)
	y, _ := json.Marshal(b)
	return bytes.Equal(x, y)
}
