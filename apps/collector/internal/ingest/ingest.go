// Package ingest defines the raw ingestion contract shared with the TypeScript
// normalizers (docs/bigzoo-os/contract.md §6, contracts/ingest-raw-document.schema.json):
// raw documents, cursors, targets, the canonical payload encoding and its hash.
package ingest

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"time"
)

// Provider identifiers stored in ingest_* tables.
const (
	ProviderChesscom = "chesscom"
	ProviderRiot     = "riot"
	ProviderDDragon  = "ddragon"
)

// SchemaVersion is the payload schema version written by this collector.
const SchemaVersion = 1

// Document is one row of ingest_raw_document, as written by the collector.
type Document struct {
	Provider      string
	ResourceKey   string
	FetchedAt     time.Time
	HTTPStatus    int
	ETag          string // empty means NULL
	LastModified  string // empty means NULL
	ContentSHA256 string
	Payload       []byte // canonical JSON (see Canonical)
	SchemaVersion int
}

// Target is one enabled ingest_target row.
type Target struct {
	Provider  string
	TargetKey string
	Config    json.RawMessage
}

// Store is the persistence the collectors need. Implementations must make
// InsertDocument idempotent on (provider, resource_key, content_sha256).
type Store interface {
	Ping(ctx context.Context) error
	EnabledTargets(ctx context.Context, provider string) ([]Target, error)
	Cursor(ctx context.Context, provider, scope string, into any) (bool, error)
	PutCursor(ctx context.Context, provider, scope string, cursor any) error
	InsertDocument(ctx context.Context, doc Document) (inserted bool, err error)
	HasResource(ctx context.Context, provider, resourceKey string) (bool, error)
}

// ErrNotJSON reports a provider body that is not a JSON document.
var ErrNotJSON = errors.New("payload is not valid JSON")

// Decode parses a provider body, keeping numbers as json.Number so that integers
// above 2^53 (Riot game ids, timestamps) survive the round trip unchanged.
func Decode(body []byte) (any, error) {
	dec := json.NewDecoder(bytes.NewReader(body))
	dec.UseNumber()
	var v any
	if err := dec.Decode(&v); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrNotJSON, err)
	}
	if dec.More() {
		return nil, fmt.Errorf("%w: trailing data", ErrNotJSON)
	}
	return v, nil
}

// Canonical encodes a decoded payload as the collector's canonical JSON: object keys
// sorted, no insignificant whitespace, HTML characters not escaped, numbers verbatim.
// It returns the bytes and their lowercase hex SHA-256 (content_sha256).
func Canonical(v any) ([]byte, string, error) {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		return nil, "", fmt.Errorf("encode canonical payload: %w", err)
	}
	out := bytes.TrimSuffix(buf.Bytes(), []byte("\n"))
	sum := sha256.Sum256(out)
	return out, hex.EncodeToString(sum[:]), nil
}

// NewDocument builds a document from a decoded, already minimized payload.
func NewDocument(provider, resourceKey string, fetchedAt time.Time, status int, etag, lastModified string, payload any) (Document, error) {
	body, sum, err := Canonical(payload)
	if err != nil {
		return Document{}, err
	}
	return Document{
		Provider:      provider,
		ResourceKey:   resourceKey,
		FetchedAt:     fetchedAt.UTC(),
		HTTPStatus:    status,
		ETag:          etag,
		LastModified:  lastModified,
		ContentSHA256: sum,
		Payload:       body,
		SchemaVersion: SchemaVersion,
	}, nil
}
