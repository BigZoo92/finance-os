package ingest

import (
	"context"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"sync"
)

// MemoryStore is an in-memory Store with the same idempotency key as Postgres.
// It backs the tests and the benchmark harness.
type MemoryStore struct {
	mu      sync.Mutex
	docs    []Document
	seen    map[string]bool
	cursors map[string][]byte
	targets []Target
}

// NewMemoryStore returns a store holding the given enabled targets.
func NewMemoryStore(targets ...Target) *MemoryStore {
	return &MemoryStore{seen: map[string]bool{}, cursors: map[string][]byte{}, targets: targets}
}

func (m *MemoryStore) Ping(context.Context) error { return nil }

func (m *MemoryStore) EnabledTargets(_ context.Context, provider string) ([]Target, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var out []Target
	for _, t := range m.targets {
		if t.Provider == provider {
			out = append(out, t)
		}
	}
	slices.SortFunc(out, func(a, b Target) int { return strings.Compare(a.TargetKey, b.TargetKey) })
	return out, nil
}

func (m *MemoryStore) Cursor(_ context.Context, provider, scope string, into any) (bool, error) {
	m.mu.Lock()
	raw, ok := m.cursors[provider+"\x00"+scope]
	m.mu.Unlock()
	if !ok {
		return false, nil
	}
	if err := json.Unmarshal(raw, into); err != nil {
		return false, fmt.Errorf("decode cursor %s/%s: %w", provider, scope, err)
	}
	return true, nil
}

func (m *MemoryStore) PutCursor(_ context.Context, provider, scope string, cursor any) error {
	raw, err := json.Marshal(cursor)
	if err != nil {
		return fmt.Errorf("encode cursor %s/%s: %w", provider, scope, err)
	}
	m.mu.Lock()
	m.cursors[provider+"\x00"+scope] = raw
	m.mu.Unlock()
	return nil
}

func (m *MemoryStore) InsertDocument(_ context.Context, doc Document) (bool, error) {
	key := doc.Provider + "\x00" + doc.ResourceKey + "\x00" + doc.ContentSHA256
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.seen[key] {
		return false, nil
	}
	m.seen[key] = true
	m.docs = append(m.docs, doc)
	return true, nil
}

func (m *MemoryStore) HasResource(_ context.Context, provider, resourceKey string) (bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return slices.ContainsFunc(m.docs, func(d Document) bool {
		return d.Provider == provider && d.ResourceKey == resourceKey
	}), nil
}

// Documents returns a copy of the stored documents in insertion order.
func (m *MemoryStore) Documents() []Document {
	m.mu.Lock()
	defer m.mu.Unlock()
	return slices.Clone(m.docs)
}

// RawCursor returns the stored cursor JSON (tests).
func (m *MemoryStore) RawCursor(provider, scope string) string {
	m.mu.Lock()
	defer m.mu.Unlock()
	return string(m.cursors[provider+"\x00"+scope])
}
