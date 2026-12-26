package main

// HTTP endpoints that create, find and join studios.

import (
	"context"
	"crypto/hmac"
	"crypto/sha1" // #nosec G505 -- coturn's REST credential scheme is HMAC-SHA1; it is not used for anything else
	"encoding/base64"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"
)

// ---- small helpers ------------------------------------------------------------

func jwtExpiry(r *http.Request) time.Time {
	tok := strings.TrimSpace(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "))
	if c, err := ValidateJWT(tok); err == nil && c.ExpiresAt != nil {
		return c.ExpiresAt.Time
	}
	return time.Now().Add(10 * time.Minute)
}

func friendOfFn(ctx context.Context, host, name string) func() bool {
	return func() bool {
		names, err := socialStore().Friends(ctx, host)
		if err != nil {
			return false // fail closed
		}
		for _, n := range names {
			if normalizeUsername(n) == normalizeUsername(name) {
				return true
			}
		}
		return false
	}
}

func (r *studioRoom) check(ctx context.Context, name string) error {
	r.mu.Lock()
	host := r.host
	err := r.mayJoinLocked(name, friendOfFn(ctx, host, name))
	r.mu.Unlock()
	return err
}

func postOnly(w http.ResponseWriter, r *http.Request) bool {
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", http.MethodPost)
		writeError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return false
	}
	return true
}

// ---- rooms --------------------------------------------------------------------

func (h *studioHub) handleCreate(w http.ResponseWriter, r *http.Request) {
	if !postOnly(w, r) {
		return
	}
	priv := r.PostFormValue("private")
	h.mu.Lock()
	room, err := h.newRoomLocked(UsernameFrom(r), priv == "1" || priv == "true")
	h.mu.Unlock()
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, map[string]string{"code": room.code})
}

func (h *studioHub) handleQuick(w http.ResponseWriter, r *http.Request) {
	if !postOnly(w, r) {
		return
	}
	me := UsernameFrom(r)
	h.mu.Lock()
	defer h.mu.Unlock()
	var best *studioRoom
	bestN := -1
	for _, rm := range h.rooms {
		rm.mu.Lock()
		open := !rm.closed && rm.public && !rm.inviteOnly && !rm.locked && !rm.friendsOnly && len(rm.members) < studioMaxMembers
		n := len(rm.members)
		rm.mu.Unlock()
		if open && n > bestN {
			best, bestN = rm, n
		}
	}
	if best == nil {
		var err error
		if best, err = h.newRoomLocked(me, false); err != nil {
			writeError(w, http.StatusServiceUnavailable, err.Error())
			return
		}
	}
	writeJSON(w, http.StatusOK, map[string]string{"code": best.code})
}

func (h *studioHub) handleJoin(w http.ResponseWriter, r *http.Request) {
	if !postOnly(w, r) {
		return
	}
	me := UsernameFrom(r)
	if !studioJoinLimiter.allow(me) {
		writeError(w, http.StatusTooManyRequests, "Slow down a little.")
		return
	}
	code := strings.ToUpper(strings.TrimSpace(r.PostFormValue("code")))
	if !roomCodeRe.MatchString(code) {
		writeError(w, http.StatusBadRequest, "That is not a studio code.")
		return
	}
	if guessBlocked(r, me) {
		w.Header().Set("Retry-After", "600")
		writeError(w, http.StatusTooManyRequests, "Too many attempts. Wait a few minutes and try again.")
		return
	}
	room := h.room(code)
	if room == nil {
		guessFailed(r, me)
		writeError(w, http.StatusNotFound, "No studio with that code.")
		return
	}
	if err := room.check(r.Context(), me); err != nil {
		writeError(w, http.StatusForbidden, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"ticket": makeTicket(code, me, jwtExpiry(r)), "code": code})
}

func (h *studioHub) handleInvites(w http.ResponseWriter, r *http.Request) {
	me := UsernameFrom(r)
	type inv struct {
		From string `json:"from"`
		Code string `json:"code"`
	}
	out := []inv{}
	h.mu.Lock()
	for _, rm := range h.rooms {
		rm.mu.Lock()
		if _, ok := rm.invited[me]; ok && !rm.closed && !rm.banned[me] {
			out = append(out, inv{From: rm.host, Code: rm.code})
		}
		rm.mu.Unlock()
	}
	h.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]any{"invites": out})
}

// handleICE hands out short-lived TURN credentials (coturn "use-auth-secret" scheme). Nothing
// permanent ever reaches a browser. Without TURN_URLS and TURN_SECRET only STUN is offered, and
// the client greys out its "relay only" switch.
func (h *studioHub) handleICE(w http.ResponseWriter, r *http.Request) {
	me := UsernameFrom(r)
	type srv struct {
		URLs       []string `json:"urls"`
		Username   string   `json:"username,omitempty"`
		Credential string   `json:"credential,omitempty"`
	}
	servers := []srv{}
	if stun := splitList(os.Getenv("STUDIO_STUN_URLS")); len(stun) > 0 {
		servers = append(servers, srv{URLs: stun})
	}
	relay := false
	turn, secret := splitList(os.Getenv("TURN_URLS")), os.Getenv("TURN_SECRET")
	if len(turn) > 0 && len(secret) >= 16 {
		exp := time.Now().Add(10 * time.Minute).Unix()
		user := strconv.FormatInt(exp, 10) + ":" + me
		mac := hmac.New(sha1.New, []byte(secret))
		mac.Write([]byte(user))
		servers = append(servers, srv{URLs: turn, Username: user, Credential: base64.StdEncoding.EncodeToString(mac.Sum(nil))})
		relay = true
	}
	writeJSON(w, http.StatusOK, map[string]any{"servers": servers, "relay_available": relay, "ttl": 600})
}

func splitList(s string) []string {
	var out []string
	for _, p := range strings.Split(s, ",") {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return out
}
