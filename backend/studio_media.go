package main

// Who may read audio, and serving it.

import (
	"net/http"
	"os"
	"sort"
	"strings"
	"time"
)

// ---- reading audio ------------------------------------------------------------

// studioCanRead is THE access rule, checked on every fetch: you are in the item's room right now,
// or every contributor agreed to publish it. A signed URL alone is never enough.
func (h *studioHub) studioCanRead(user string, it studioItem) bool {
	if it.Quarantined || it.Removed {
		return false
	}
	if it.Published {
		return true
	}
	if rm := h.liveRoom(it.Room); rm != nil {
		return rm.isMember(user)
	}
	return false
}

func (h *studioHub) handleMediaURL(w http.ResponseWriter, r *http.Request) {
	me := UsernameFrom(r)
	id := r.URL.Query().Get("id")
	if !studioIDRe.MatchString(id) {
		writeError(w, http.StatusBadRequest, "Bad id.")
		return
	}
	it, ok := studioStore.view(id)
	if !ok || !h.studioCanRead(me, it) {
		writeError(w, http.StatusNotFound, "Not found.") // same answer for "missing" and "not yours"
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"url": "/api/studio/media/" + id + "?" + signMedia(id, me), "ttl": int(studioSigTTL.Seconds())})
}

func (h *studioHub) handleMedia(w http.ResponseWriter, r *http.Request) {
	setSecurityHeaders(w)
	applyCORS(w, r)
	if r.Method == http.MethodOptions {
		if !originAllowed(r) {
			writeError(w, http.StatusForbidden, "Origin not allowed")
			return
		}
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		writeError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	if !apiLimiter.allow(clientIP(r)) {
		w.Header().Set("Retry-After", "60")
		writeError(w, http.StatusTooManyRequests, "Too many requests")
		return
	}
	id := strings.TrimPrefix(r.URL.Path, "/api/studio/media/")
	q := r.URL.Query()
	user := q.Get("u")
	if !studioIDRe.MatchString(id) || !studioNameRe.MatchString(user) || !verifyMedia(id, user, q.Get("e"), q.Get("s")) {
		writeError(w, http.StatusForbidden, "Link expired.")
		return
	}
	it, ok := studioStore.view(id)
	if !ok || !h.studioCanRead(user, it) {
		writeError(w, http.StatusNotFound, "Not found.")
		return
	}
	f, err := os.Open(it.Path)
	if err != nil {
		writeError(w, http.StatusNotFound, "Not found.")
		return
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		writeError(w, http.StatusNotFound, "Not found.")
		return
	}
	_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(120 * time.Second))
	hd := w.Header()
	hd.Set("Content-Type", "audio/mp4")
	hd.Set("X-Content-Type-Options", "nosniff")
	hd.Set("Content-Disposition", `attachment; filename="studio-audio.m4a"`) // never the uploader's name
	hd.Set("Cache-Control", "private, no-store")
	hd.Set("Cross-Origin-Resource-Policy", "cross-origin") // the app and the API are on different origins
	http.ServeContent(w, r, "", st.ModTime(), f)
}

func (h *studioHub) handlePublished(w http.ResponseWriter, r *http.Request) {
	type row struct {
		ID           string   `json:"id"`
		Title        string   `json:"title"`
		Owner        string   `json:"owner"`
		Contributors []string `json:"contributors"`
		DurMs        int      `json:"dur_ms"`
	}
	out := []row{}
	studioStore.mu.Lock()
	for _, it := range studioStore.items {
		if it.Published && !it.Quarantined && !it.Removed {
			out = append(out, row{it.ID, it.Title, it.Owner, append([]string(nil), it.Contributors...), it.DurMs})
		}
	}
	studioStore.mu.Unlock()
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	if len(out) > 100 {
		out = out[:100]
	}
	writeJSON(w, http.StatusOK, map[string]any{"tracks": out})
}
