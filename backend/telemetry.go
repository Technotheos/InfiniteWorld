package main

import (
	"context"
	"net/http"
	"sync"
	"time"
)

// ---------------------------------------------------------------------------
// Counters for the moments the server pushes back: a rate limit refused
// something (ratelimit.*) or a client read too slowly and was dropped
// (backpressure.*). Only names and counts are kept, never who or what.
//
//	GET /api/admin/telemetry     audit.read
//
// Counts are held in memory since the last restart. What is new is also written
// to the audit log every few minutes, so there is a history without one row
// per refused message (which a flood could use to fill the table).
// ---------------------------------------------------------------------------

const telemetryFlushEvery = 5 * time.Minute

type counterSet struct {
	mu      sync.Mutex
	total   map[string]int64
	flushed map[string]int64
	since   time.Time
}

func newCounterSet() *counterSet {
	return &counterSet{total: map[string]int64{}, flushed: map[string]int64{}, since: time.Now()}
}

var telemetry = newCounterSet()

func (c *counterSet) hit(name string) {
	if name == "" {
		return
	}
	c.mu.Lock()
	c.total[name]++
	c.mu.Unlock()
}

func (c *counterSet) snapshot() (map[string]int64, time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()
	out := make(map[string]int64, len(c.total))
	for k, v := range c.total {
		out[k] = v
	}
	return out, c.since
}

// drain returns what was counted since the last drain.
func (c *counterSet) drain() map[string]any {
	c.mu.Lock()
	defer c.mu.Unlock()
	out := map[string]any{}
	for k, v := range c.total {
		if d := v - c.flushed[k]; d > 0 {
			out[k] = d
			c.flushed[k] = v
		}
	}
	return out
}

func flushTelemetry(ctx context.Context) {
	if d := telemetry.drain(); len(d) > 0 {
		writeAudit(ctx, AuditEvent{Actor: "system", Action: "telemetry.limits", Success: true, Detail: d})
	}
}

func telemetryLoop(ctx context.Context) {
	t := time.NewTicker(telemetryFlushEvery)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			flushTelemetry(ctx)
		}
	}
}

var AdminTelemetryHandler = adminRoute(http.MethodGet, PermAuditRead, func(w http.ResponseWriter, _ *http.Request) {
	counts, since := telemetry.snapshot()
	writeJSON(w, http.StatusOK, map[string]any{"since": since.UTC(), "counts": counts})
})

// dropped counts a slow client once, however many messages arrive before its socket has closed.
func dropped(name string, done <-chan struct{}, once *sync.Once) {
	select {
	case <-done:
	default:
		once.Do(func() { telemetry.hit("backpressure." + name) })
	}
}
