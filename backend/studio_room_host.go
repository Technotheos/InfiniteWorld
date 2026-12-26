package main

// Controls that only the host of a studio may use.

import (
	"encoding/json"
	"time"
)

// ---- host controls ----------------------------------------------------------

func (r *studioRoom) hostLocked(m *studioMember, p json.RawMessage, now time.Time) {
	if m.role != roleHost || !m.bMisc.allow() {
		return
	}
	var v struct {
		Op    string `json:"op"`
		Name  string `json:"name"`
		On    bool   `json:"on"`
		Role  string `json:"role"`
		Force bool   `json:"force"`
	}
	if !decodeStrict(p, &v) {
		return
	}
	target := r.members[v.Name]
	switch v.Op {
	case "lock":
		r.locked = v.On
	case "invite_only":
		r.inviteOnly = v.On
		r.quiet.Store(v.On)
		r.presenceLocked()
	case "friends_only":
		r.friendsOnly = v.On
	case "invite":
		name := normalizeUsername(v.Name)
		if !studioNameRe.MatchString(name) || name == m.name || r.banned[name] || len(r.invited) >= studioMaxInvites {
			return
		}
		r.invited[name] = now
	case "uninvite":
		delete(r.invited, normalizeUsername(v.Name))
	case "mute":
		if target == nil || target == m {
			return
		}
		target.muted = v.On
		if v.On {
			target.mic = false
			if target.rec == "recording" {
				target.rec = "idle" // muting also stops their capture; their own device is told below
			}
			r.errLocked(target, "muted", "The host muted you.", nil)
		}
	case "role":
		if target == nil || target == m || target.role == roleHost || (v.Role != roleProducer && v.Role != roleListener) {
			return
		}
		if v.Role == roleProducer && target.role != roleProducer && r.producersLocked() >= studioMaxProducers {
			r.errLocked(m, "full", "Every producer seat is taken.", nil)
			return
		}
		target.role = v.Role
		if v.Role == roleListener && target.rec != "idle" {
			target.rec = "idle"
		}
	case "kick":
		if target == nil || target == m {
			return
		}
		r.banned[target.name] = true
		delete(r.invited, target.name)
		if c := target.client; c != nil {
			r.sendLocked(target, "kicked", map[string]string{"message": "The host removed you from this studio."})
			go c.closeAfter(300 * time.Millisecond)
			presenceHub.ClearRoom(target.name, "")
		}
		r.forgetLocked(target.name)
	case "close":
		if held := r.heldByLocked(); len(held) > 0 && !v.Force {
			// "Nobody leaves until the track is done": the host must say so twice.
			r.errLocked(m, "held", "Someone is still recording.", map[string]any{"held_by": held})
			return
		}
		r.shutdownLocked("The host closed the studio.")
		return
	default:
		return
	}
	r.syncLocked()
}
