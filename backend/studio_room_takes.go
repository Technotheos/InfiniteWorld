package main

// Recorded takes, and membership checks used outside the socket.

import (
	"math"
)

// ---- takes ------------------------------------------------------------------

// landed is called by the upload handler once a file passed the whole pipeline.
func (r *studioRoom) landed(it *studioItem) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.closed {
		return
	}
	m := r.members[it.Owner]
	studioStore.mu.Lock()
	if m != nil && it.Kind == "take" {
		it.StartBeat = m.startBeat
		m.rec = "idle"
	}
	if it.Kind == "take" {
		secPerBeat := 60.0 / float64(r.bpm)
		it.LenBeats = int(math.Ceil(float64(it.DurMs) / 1000.0 / secPerBeat))
		if it.LenBeats < 1 {
			it.LenBeats = 1
		}
	}
	studioStore.mu.Unlock()
	r.takes = append(r.takes, it.ID)
	r.touched = true
	if cur, ok := studioStore.view(it.ID); ok {
		r.broadcastLocked("take", r.takeViewLocked(cur))
	}
	r.syncLocked()
}

func (r *studioRoom) removeItemLocked(id string) {
	for i, t := range r.takes {
		if t == id {
			r.takes = append(r.takes[:i], r.takes[i+1:]...)
			break
		}
	}
	// A removed track also leaves the queue.
	for i := len(r.queue) - 1; i >= 0; i-- {
		if r.queue[i].Src == "track:"+id {
			r.queue = append(r.queue[:i], r.queue[i+1:]...)
		}
	}
	studioStore.drop(id)
	r.broadcastLocked("take_gone", map[string]string{"id": id})
}

// pull is the takedown path (moderator or auto-quarantine): remove it from the room and from disk.
func (r *studioRoom) pull(id string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if !r.closed {
		r.removeItemLocked(id)
		r.syncLocked()
	}
}

// ---- who may do what outside the socket --------------------------------------

func (r *studioRoom) memberRole(name string) (string, bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.closed {
		return "", false
	}
	m := r.members[name]
	if m == nil || m.client == nil {
		return "", false
	}
	return m.role, true
}

func (r *studioRoom) isMember(name string) bool {
	_, ok := r.memberRole(name)
	return ok
}
