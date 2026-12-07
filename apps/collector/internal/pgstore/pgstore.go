// Package pgstore implements ingest.Store on PostgreSQL with pgx. pgx is the one
// third-party dependency of the collector: the standard library has no Postgres
// driver, and pgx is the maintained native one (pooling, jsonb, context support).
package pgstore

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"finance-os/collector/internal/ingest"
)

type Store struct {
	pool *pgxpool.Pool
}

// Open creates a small pool (the collector is serial per provider). It does not
// connect yet: a database outage leaves the process healthy but not ready.
func Open(ctx context.Context, databaseURL string) (*Store, error) {
	cfg, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		// pgx parse errors can echo the connection string: never wrap them.
		return nil, errors.New("DATABASE_URL is not a valid PostgreSQL connection string")
	}
	cfg.MaxConns = 4
	cfg.MinConns = 0
	cfg.MaxConnIdleTime = 5 * time.Minute
	cfg.ConnConfig.RuntimeParams["application_name"] = "bigzoo-collector"
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, fmt.Errorf("create pool: %w", err)
	}
	return &Store{pool: pool}, nil
}

func (s *Store) Close() { s.pool.Close() }

func (s *Store) Ping(ctx context.Context) error { return s.pool.Ping(ctx) }

func (s *Store) EnabledTargets(ctx context.Context, provider string) ([]ingest.Target, error) {
	rows, err := s.pool.Query(ctx,
		`SELECT target_key, config FROM ingest_target WHERE provider = $1 AND enabled ORDER BY target_key`, provider)
	if err != nil {
		return nil, fmt.Errorf("query ingest_target: %w", err)
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (ingest.Target, error) {
		t := ingest.Target{Provider: provider}
		var cfg []byte
		if err := row.Scan(&t.TargetKey, &cfg); err != nil {
			return t, err
		}
		t.Config = json.RawMessage(cfg)
		return t, nil
	})
}

func (s *Store) Cursor(ctx context.Context, provider, scope string, into any) (bool, error) {
	var raw []byte
	err := s.pool.QueryRow(ctx,
		`SELECT cursor FROM ingest_cursor WHERE provider = $1 AND scope_key = $2`, provider, scope).Scan(&raw)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("read ingest_cursor: %w", err)
	}
	if err := json.Unmarshal(raw, into); err != nil {
		return false, fmt.Errorf("decode ingest_cursor: %w", err)
	}
	return true, nil
}

func (s *Store) PutCursor(ctx context.Context, provider, scope string, cursor any) error {
	raw, err := json.Marshal(cursor)
	if err != nil {
		return fmt.Errorf("encode cursor: %w", err)
	}
	_, err = s.pool.Exec(ctx, `
		INSERT INTO ingest_cursor (provider, scope_key, cursor, updated_at)
		VALUES ($1, $2, $3::jsonb, now())
		ON CONFLICT (provider, scope_key) DO UPDATE SET cursor = EXCLUDED.cursor, updated_at = EXCLUDED.updated_at`,
		provider, scope, string(raw))
	if err != nil {
		return fmt.Errorf("write ingest_cursor: %w", err)
	}
	return nil
}

// InsertDocument is idempotent on (provider, resource_key, content_sha256).
func (s *Store) InsertDocument(ctx context.Context, d ingest.Document) (bool, error) {
	tag, err := s.pool.Exec(ctx, `
		INSERT INTO ingest_raw_document
			(provider, resource_key, fetched_at, http_status, etag, last_modified, content_sha256, payload, schema_version)
		VALUES ($1, $2, $3, $4, NULLIF($5, ''), NULLIF($6, ''), $7, $8::jsonb, $9)
		ON CONFLICT (provider, resource_key, content_sha256) DO NOTHING`,
		d.Provider, d.ResourceKey, d.FetchedAt, d.HTTPStatus, d.ETag, d.LastModified, d.ContentSHA256, string(d.Payload), d.SchemaVersion)
	if err != nil {
		return false, fmt.Errorf("insert ingest_raw_document: %w", err)
	}
	return tag.RowsAffected() == 1, nil
}

func (s *Store) HasResource(ctx context.Context, provider, resourceKey string) (bool, error) {
	var ok bool
	err := s.pool.QueryRow(ctx,
		`SELECT EXISTS (SELECT 1 FROM ingest_raw_document WHERE provider = $1 AND resource_key = $2)`,
		provider, resourceKey).Scan(&ok)
	if err != nil {
		return false, fmt.Errorf("query ingest_raw_document: %w", err)
	}
	return ok, nil
}
