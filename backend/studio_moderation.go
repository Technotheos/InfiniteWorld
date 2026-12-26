package main

// Reports and admin takedown.

import (
	"net/http"
	"time"
)

// ---- report and takedown ------------------------------------------------------

func (h *studioHub) handleReport(w http.ResponseWriter, r *http.Request) {
	if !postOnly(w, r) {
		return
	}
	me := UsernameFrom(r)
	if !studioReportLimiter.allow(me) {
		writeError(w, http.StatusTooManyRequests, "Too many reports. Thank you; a moderator will look.")
		return
	}
	id := r.PostFormValue("id")
	reason := r.PostFormValue("reason")
	if !studioIDRe.MatchString(id) || (reason != "copyright" && reason != "abuse" && reason != "other") {
		writeError(w, http.StatusBadRequest, "Pick a reason.")
		return
	}
	it, ok := studioStore.view(id)
	if !ok || !h.studioCanRead(me, it) {
		writeError(w, http.StatusNotFound, "Not found.")
		return
	}
	detail := stripText(r.PostFormValue("detail"), 300, true)

	quarantine := false
	studioStore.mu.Lock()
	if live := studioStore.items[id]; live != nil {
		live.Reporters[me] = true
		if len(live.Reporters) >= studioReportQuorum && !live.Quarantined {
			live.Quarantined, quarantine = true, true
		}
	}
	studioStore.mu.Unlock()

	h.mu.Lock()
	h.repSeq++
	h.reports = append(h.reports, studioReport{ID: h.repSeq, Item: id, Room: it.Room, Owner: it.Owner, Reporter: me, Reason: reason, Detail: detail, At: time.Now()})
	if len(h.reports) > studioMaxReports {
		h.reports = h.reports[len(h.reports)-studioMaxReports:]
	}
	h.mu.Unlock()

	if quarantine {
		if rm := h.room(it.Room); rm != nil {
			rm.refresh()
		}
	}
	auditOK(r, "studio.report", id, map[string]any{"reason": reason, "quarantined": quarantine})
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (r *studioRoom) refresh() {
	r.mu.Lock()
	defer r.mu.Unlock()
	if !r.closed {
		r.syncLocked()
	}
}

func (h *studioHub) adminReports(w http.ResponseWriter, r *http.Request) {
	h.mu.Lock()
	out := append([]studioReport(nil), h.reports...)
	h.mu.Unlock()
	for i, j := 0, len(out)-1; i < j; i, j = i+1, j-1 {
		out[i], out[j] = out[j], out[i]
	}
	writeJSON(w, http.StatusOK, map[string]any{"reports": out})
}

// adminTakedown deletes the audio for good: out of the room, off the disk, out of the owner's quota.
func (h *studioHub) adminTakedown(w http.ResponseWriter, r *http.Request) {
	id := r.PostFormValue("id")
	if !studioIDRe.MatchString(id) {
		writeError(w, http.StatusBadRequest, "Bad id.")
		return
	}
	it, ok := studioStore.view(id)
	if !ok {
		writeError(w, http.StatusNotFound, "Not found.")
		return
	}
	if rm := h.room(it.Room); rm != nil {
		rm.pull(id)
	} else {
		studioStore.drop(id)
	}
	audit(r, AuditEvent{Action: "studio.takedown", Target: id, Success: true,
		Detail: map[string]any{"owner": it.Owner, "room": it.Room, "note": clip(stripText(r.PostFormValue("note"), 200, false), 200)}})
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}
