package main

// Closing a studio and its periodic tick.

import (
	"os"
	"time"
)

// ---- lifecycle ----------------------------------------------------------------

func (r *studioRoom) shutdownLocked(msg string) {
	if r.closed {
		return
	}
	r.closed = true
	if p := r.hub.roomFile(r.code); p != "" {
		_ = os.Remove(p) // closed on purpose: do not bring it back
	}
	r.broadcastLocked("closing", map[string]string{"message": msg})
	for _, m := range r.members {
		if m.client != nil {
			presenceHub.ClearRoom(m.name, "")
			go m.client.closeAfter(400 * time.Millisecond)
		}
	}
	r.live.Store(0)
	r.producers.Store(0)
	studioStore.markRoomClosed(r.code)
	go r.hub.forgetRoom(r)
}

// tick does the housekeeping: stuck recording flags, absent host, idle rooms.
func (r *studioRoom) tick(now time.Time) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.closed {
		return
	}
	changed := false
	var connected int
	for _, n := range append([]string(nil), r.order...) {
		m := r.members[n]
		if m == nil {
			continue
		}
		if m.client != nil {
			connected++
		}
		if m.rec == "recording" && now.Sub(m.recSince) > studioRecMax {
			m.rec, changed = "idle", true
		}
		if m.rec == "ready" && now.Sub(m.recSince) > studioReadyMax {
			m.rec, changed = "idle", true
		}
		if m.client == nil && !m.lostAt.IsZero() && now.Sub(m.lostAt) > studioMemberGone && m.rec == "idle" {
			r.forgetLocked(n)
			changed = true
		}
	}
	// Host gone for a while: hand the console to the longest-serving connected producer.
	if h := r.members[r.host]; h == nil || (h.client == nil && !h.lostAt.IsZero() && now.Sub(h.lostAt) > studioHostAbsent) {
		for _, n := range r.order {
			if c := r.members[n]; c != nil && c.client != nil && c.name != r.host && c.role == roleProducer {
				if h != nil {
					h.role = roleProducer
				}
				c.role, r.host = roleHost, c.name
				changed = true
				break
			}
		}
	}
	if connected == 0 {
		if r.emptySince.IsZero() {
			r.emptySince = now
		}
		grace := studioEmptyGrace
		if len(r.heldByLocked()) > 0 {
			grace = studioHeldGrace
		}
		if now.Sub(r.emptySince) > grace {
			if r.touched && r.hub.saveDir != "" {
				r.sleepLocked()
				return
			}
			r.shutdownLocked("The studio was empty for too long.")
			return
		}
	} else {
		r.emptySince = time.Time{}
	}
	// The lounge: when a house loop or track has run its length, move on.
	if r.playingQ != nil && now.UnixMilli()-r.playingQ.Since > r.playingQ.Len+1500 {
		r.advanceQueueLocked(now.UnixMilli())
		changed = true
	}
	if changed {
		r.syncLocked()
	}
}
