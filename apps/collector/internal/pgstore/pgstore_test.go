package pgstore

import (
	"context"
	"encoding/json"
	"os"
	"strings"
	"testing"
	"time"

	"finance-os/collector/internal/ingest"
)

// ddl mirrors migration 0056 (packages/db/src/schema/ingest.ts) for the
// integration test, inside a throwaway schema.
const ddl = `
CREATE TABLE ingest_raw_document (
  id bigserial PRIMARY KEY,
  provider text NOT NULL,
  resource_key text NOT NULL,
  fetched_at timestamptz NOT NULL,
  http_status integer NOT NULL,
  etag text,
  last_modified text,
  content_sha256 text NOT NULL,
  payload jsonb NOT NULL,
  schema_version integer NOT NULL DEFAULT 1,
  processed_at timestamptz,
  CONSTRAINT ingest_raw_document_provider_resource_sha_uq UNIQUE (provider, resource_key, content_sha256)
);
CREATE TABLE ingest_cursor (
  provider text NOT NULL, scope_key text NOT NULL, cursor jsonb NOT NULL, updated_at timestamptz NOT NULL,
  PRIMARY KEY (provider, scope_key)
);
CREATE TABLE ingest_target (
  provider text NOT NULL, target_key text NOT NULL, config jsonb NOT NULL,
  enabled boolean NOT NULL DEFAULT false, updated_at timestamptz NOT NULL,
  PRIMARY KEY (provider, target_key)
);`

// TestPostgresStore runs against COLLECTOR_TEST_DATABASE_URL (a disposable
// database, never production) and is skipped without it.
func TestPostgresStore(t *testing.T) {
	url := os.Getenv("COLLECTOR_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("COLLECTOR_TEST_DATABASE_URL not set")
	}
	ctx := context.Background()
	schema := "collector_test_" + strings.ToLower(time.Now().Format("150405"))
	s, err := Open(ctx, url+sep(url)+"search_path="+schema)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Close)
	if _, err := s.pool.Exec(ctx, "CREATE SCHEMA "+schema); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = s.pool.Exec(context.Background(), "DROP SCHEMA "+schema+" CASCADE") })
	if _, err := s.pool.Exec(ctx, ddl); err != nil {
		t.Fatal(err)
	}
	if _, err := s.pool.Exec(ctx, `INSERT INTO ingest_target VALUES
		('chesscom','b','{}',true,now()), ('chesscom','a','{}',true,now()), ('chesscom','off','{}',false,now()), ('riot','r','{}',true,now())`); err != nil {
		t.Fatal(err)
	}
	targets, err := s.EnabledTargets(ctx, "chesscom")
	if err != nil || len(targets) != 2 || targets[0].TargetKey != "a" {
		t.Fatalf("targets %v %v", targets, err)
	}

	doc, err := ingest.NewDocument("chesscom", "chesscom:profile:a", time.Now(), 200, `"e"`, "", map[string]any{"n": json.Number("9007199254740993")})
	if err != nil {
		t.Fatal(err)
	}
	for i, want := range []bool{true, false} {
		got, err := s.InsertDocument(ctx, doc)
		if err != nil || got != want {
			t.Fatalf("insert %d: %v %v", i, got, err)
		}
	}
	var lastModified *string
	var big string
	if err := s.pool.QueryRow(ctx, `SELECT last_modified, payload->>'n' FROM ingest_raw_document`).Scan(&lastModified, &big); err != nil {
		t.Fatal(err)
	}
	if lastModified != nil || big != "9007199254740993" {
		t.Fatalf("empty last_modified must be NULL and big ints exact: %v %s", lastModified, big)
	}
	if ok, err := s.HasResource(ctx, "chesscom", "chesscom:profile:a"); err != nil || !ok {
		t.Fatalf("HasResource %v %v", ok, err)
	}

	type cur struct{ ETag string }
	if found, err := s.Cursor(ctx, "chesscom", "res:x", &cur{}); err != nil || found {
		t.Fatalf("missing cursor: %v %v", found, err)
	}
	for _, v := range []string{"one", "two"} {
		if err := s.PutCursor(ctx, "chesscom", "res:x", cur{ETag: v}); err != nil {
			t.Fatal(err)
		}
	}
	var got cur
	if found, err := s.Cursor(ctx, "chesscom", "res:x", &got); err != nil || !found || got.ETag != "two" {
		t.Fatalf("cursor upsert: %v %v %v", got, found, err)
	}
}

func TestOpenNeverEchoesTheConnectionString(t *testing.T) {
	_, err := Open(context.Background(), "postgres://user:s3cret@host:notaport/db")
	if err == nil || strings.Contains(err.Error(), "s3cret") {
		t.Fatalf("got %v", err)
	}
}

func sep(url string) string {
	if strings.Contains(url, "?") {
		return "&"
	}
	return "?"
}
