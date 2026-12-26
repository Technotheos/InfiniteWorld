package main

// Who may join a studio, joining and leaving.

import (
	"errors"
	"time"
)

// ---- joining ----------------------------------------------------------------

// mayJoinLocked applies the room's rules. It runs when a ticket is issued AND again
// when the socket connects, because a lot can change in 45 seconds.
func (r *studioRoom) mayJoinLocked(name string, isFriendOfHost func() bool) error {
	if r.closed {
		return errStudioClosed
	}
	isOwner := r.owner != "" && name == r.owner
	if r.banned[name] && !isOwner {
		return errors.New("you were removed from this studio")
	}
	if m := r.members[name]; m != nil {
		return nil // already aboard (a reconnect): the rules applied when they first came in
	}
	if name == r.host || isOwner {
		return nil
	}
	_, invited := r.invited[name]
	if r.locked && !invited {
		return errors.New("this studio is locked")
	}
	if r.inviteOnly && !invited {
		return errors.New("this studio is invite-only")
	}
	if r.friendsOnly && !invited && !isFriendOfHost() {
		return errors.New("this studio is for the host's friends")
	}
	if len(r.members) >= studioMaxMembers {
		return errors.New("this studio is full")
	}
	return nil
}

func (r *studioRoom) producersLocked() int {
	n := 0
	for _, m := range r.members {
		if m.role == roleHost || m.role == roleProducer {
			n++
		}
	}
	return n
}

func (r *studioRoom) join(c *studioClient, isFriendOfHost func() bool) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if err := r.mayJoinLocked(c.name, isFriendOfHost); err != nil {
		return err
	}
	m := r.members[c.name]
	if m == nil {
		role := roleProducer
		if c.name == r.host {
			role = roleHost
		} else if r.producersLocked() >= studioMaxProducers {
			role = roleListener
		}
		m = &studioMember{name: c.name, role: role, color: r.nextColor % 8, rec: "idle", joinedAt: time.Now(),
			bStep: newBucket(25, 40).named("studio.step"), bChat: newBucket(1, 3).named("studio.chat"), bMisc: newBucket(6, 12).named("studio.misc"), bVoice: newBucket(3, 6).named("studio.voice"), bNote: newBucket(10, 24).named("studio.note")}
		r.nextColor++
		r.members[c.name] = m
		r.order = append(r.order, c.name)
		delete(r.invited, c.name)
	}
	if r.restored && c.name == r.owner {
		if h := r.members[r.host]; h != nil && h != m {
			h.role = roleProducer
		}
		m.role, r.host, r.restored = roleHost, c.name, false
	}
	if m.client != nil && m.client != c {
		old := m.client
		go old.close() // same person in a second tab: the newest connection wins
	}
	m.client = c
	m.lostAt = time.Time{}
	r.emptySince = time.Time{}
	r.sendLocked(m, "hello", map[string]any{"protocol": protocolVersion, "you": m.name})
	r.syncLocked()
	r.presenceLocked()
	return nil
}

// presenceLocked tells friends where everyone is. Never a code, so no "Join" shortcut: friends
// get in through the doorway (public quick-join) or an invite. Private studios say so, which
// is what makes the sealed iris show on their doorway.
func (r *studioRoom) presenceLocked() {
	name := "Starship Studio"
	if r.inviteOnly {
		name = "Private session"
	}
	for _, m := range r.members {
		if m.client != nil {
			presenceHub.SetRoom(m.name, RoomRef{Map: "studio", Name: name})
		}
	}
}

func (r *studioRoom) leave(c *studioClient) {
	r.mu.Lock()
	defer r.mu.Unlock()
	m := r.members[c.name]
	if m == nil || m.client != c {
		return // replaced by a newer connection
	}
	m.client = nil
	m.lostAt = time.Now()
	m.voiceOn, m.mic, m.cam = false, false, false
	presenceHub.ClearRoom(m.name, "")
	// A member who is not holding the room open just leaves. One who is mid-recording
	// stays on the list (offline) so everybody can see who the room is waiting for.
	if m.rec == "idle" {
		r.forgetLocked(m.name)
	}
	r.syncLocked()
}

func (r *studioRoom) forgetLocked(name string) {
	delete(r.members, name)
	for i, n := range r.order {
		if n == name {
			r.order = append(r.order[:i], r.order[i+1:]...)
			break
		}
	}
}
