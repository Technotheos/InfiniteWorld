package main

// Handling of the messages a studio member sends over the socket.

import (
	"bytes"
	"encoding/json"
	"math"
	"sort"
	"time"
)

// ---- messages ---------------------------------------------------------------

func decodeStrict(raw []byte, v any) bool {
	if len(raw) == 0 {
		raw = []byte("{}")
	}
	d := json.NewDecoder(bytes.NewReader(raw))
	d.DisallowUnknownFields()
	if d.Decode(v) != nil {
		return false
	}
	return !d.More()
}

func (r *studioRoom) isProducer(m *studioMember) bool {
	return m.role == roleHost || m.role == roleProducer
}

func (r *studioRoom) handle(c *studioClient, msg ClientMsg) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.closed {
		return
	}
	m := r.members[c.name]
	if m == nil || m.client != c {
		return
	}
	now := time.Now()
	nowMs := now.UnixMilli()
	p := msg.Payload

	if r.rec != nil && replayStudioMsgs[msg.Type] {
		before := r.docLocked()
		defer func() { r.recordEditLocked(m, msg, before, nowMs) }() // runs before the unlock above
	}

	switch msg.Type {
	case "ping", "voice", "rtc", "rec":
	default:
		if r.isProducer(m) {
			r.touched = true
		}
	}

	switch msg.Type {
	case "ping":
		var v struct {
			T float64 `json:"t"`
		}
		if !m.bMisc.allow() || !decodeStrict(p, &v) {
			return
		}
		r.sendLocked(m, "pong", map[string]any{"t": v.T, "now": nowMs})

	case "step":
		var v struct {
			T  int  `json:"t"`
			S  int  `json:"s"`
			On bool `json:"on"`
			V  *int `json:"v"` // optional velocity for a new pad
		}
		if !r.isProducer(m) || !m.bStep.allow() || !decodeStrict(p, &v) ||
			v.T < 0 || v.T >= studioTracks || v.S < 0 || v.S >= studioSteps ||
			(v.V != nil && (*v.V < 1 || *v.V > 127)) {
			return
		}
		by := ""
		vel := uint8(0)
		if v.On {
			by = m.name
			vel = studioDefaultVel(v.T, v.S)
			if v.V != nil {
				vel = uint8(*v.V)
			}
		}
		if v.On && r.grid[v.T][v.S] == by && r.vel[v.T][v.S] == vel {
			return // already exactly this: nothing to say
		}
		r.setPad(v.T, v.S, by, vel)
		r.broadcastLocked("step", map[string]any{"t": v.T, "s": v.S, "on": v.On, "v": vel, "by": m.name, "at": nowMs})

	case "vel":
		// Change how hard an existing pad hits without changing who placed it.
		var v struct {
			T int `json:"t"`
			S int `json:"s"`
			V int `json:"v"`
		}
		if !r.isProducer(m) || !m.bStep.allow() || !decodeStrict(p, &v) ||
			v.T < 0 || v.T >= studioTracks || v.S < 0 || v.S >= studioSteps || v.V < 1 || v.V > 127 ||
			r.grid[v.T][v.S] == "" || int(r.vel[v.T][v.S]) == v.V {
			return
		}
		r.vel[v.T][v.S] = uint8(v.V)
		r.broadcastLocked("vel", map[string]any{"t": v.T, "s": v.S, "v": v.V, "by": m.name})

	case "note_add", "note_move", "note_resize", "note_vel", "note_del", "note_clear", "key", "instr", "bars", "send", "nmix", "fx":
		r.musicLocked(m, msg.Type, p, nowMs)

	case "kit":
		var v struct {
			T  int    `json:"t"`
			ID string `json:"id"`
		}
		if !r.isProducer(m) || !m.bMisc.allow() || !decodeStrict(p, &v) || !studioDrumTrack(v.T) || !studioKitIDs[v.ID] || r.kits[v.T] == v.ID {
			return
		}
		r.kits[v.T] = v.ID
		r.broadcastLocked("kit", map[string]any{"t": v.T, "id": v.ID, "by": m.name})

	case "mix":
		var v struct {
			T    int   `json:"t"`
			Vol  *int  `json:"vol"`
			Mute *bool `json:"mute"`
		}
		if !r.isProducer(m) || !m.bStep.allow() || !decodeStrict(p, &v) || v.T < 0 || v.T >= studioTracks ||
			(v.Vol == nil && v.Mute == nil) || (v.Vol != nil && (*v.Vol < 0 || *v.Vol > 100)) {
			return
		}
		if v.Vol != nil {
			r.vol[v.T] = uint8(*v.Vol)
		}
		if v.Mute != nil {
			r.mute[v.T] = *v.Mute
		}
		r.broadcastLocked("mix", map[string]any{"t": v.T, "vol": int(r.vol[v.T]), "mute": r.mute[v.T], "by": m.name})

	case "swing":
		var v struct {
			V int `json:"v"`
		}
		if !r.isProducer(m) || !m.bStep.allow() || !decodeStrict(p, &v) || v.V < studioMinSwing || v.V > studioMaxSwing || v.V == r.swing {
			return
		}
		r.swing = v.V
		r.broadcastLocked("swing", map[string]any{"v": v.V, "by": m.name})

	case "clear":
		if m.role != roleHost || !m.bMisc.allow() {
			return
		}
		r.grid = [studioTracks][studioSteps]string{}
		r.vel = [studioTracks][studioSteps]uint8{}
		r.notes = nil
		r.syncLocked()

	case "bpm":
		var v struct {
			BPM int `json:"bpm"`
		}
		if m.role != roleHost || !m.bMisc.allow() || !decodeStrict(p, &v) || v.BPM < studioMinBPM || v.BPM > studioMaxBPM {
			return
		}
		r.rebase(nowMs) // no jump in the beat when the tempo changes
		r.bpm = v.BPM
		r.syncLocked()

	case "transport":
		var v struct {
			Playing bool `json:"playing"`
		}
		if m.role != roleHost || !m.bMisc.allow() || !decodeStrict(p, &v) || v.Playing == r.playing {
			return
		}
		r.rebase(nowMs)
		r.playing = v.Playing
		if v.Playing {
			r.epoch = nowMs
		}
		r.syncLocked()

	case "rec":
		var v struct {
			State string `json:"state"`
		}
		if !r.isProducer(m) || !m.bMisc.allow() || !decodeStrict(p, &v) {
			return
		}
		switch v.State {
		case "recording":
			if m.muted {
				r.errLocked(m, "muted", "The host has muted you.", nil)
				return
			}
			m.startBeat = int(math.Round(r.beatAt(nowMs))) // snapped to the beat by the server
			m.recSince = now
		case "ready":
			if m.rec != "recording" {
				return
			}
			m.recSince = now
		case "idle":
		default:
			return
		}
		m.rec = v.State
		r.syncLocked()

	case "voice":
		var v struct {
			On  bool `json:"on"`
			Mic bool `json:"mic"`
			Cam bool `json:"cam"`
		}
		if !m.bVoice.allow() || !decodeStrict(p, &v) {
			return
		}
		m.voiceOn, m.mic, m.cam = v.On, v.On && v.Mic && !m.muted, v.On && v.Cam
		r.syncLocked()

	case "rtc":
		// Signalling only: the server relays offers and answers between two people who are both
		// in the booth, never looks inside, and never carries audio or video. A muted member's
		// signalling is dropped, so nobody can open a NEW audio path to them.
		var v struct {
			To   string `json:"to"`
			Kind string `json:"kind"`
			SDP  string `json:"sdp"`
		}
		if !m.voiceOn || !decodeStrict(p, &v) || (v.Kind != "offer" && v.Kind != "answer") ||
			v.SDP == "" || len(v.SDP) > maxSDPBytes || v.To == m.name {
			return
		}
		if t := r.members[v.To]; t != nil && t.voiceOn && t.client != nil && !t.muted && !m.muted {
			r.sendLocked(t, "rtc", map[string]string{"from": m.name, "kind": v.Kind, "sdp": v.SDP})
		}

	case "chat":
		var v struct {
			Text string `json:"text"`
		}
		if !m.bChat.allow() || !decodeStrict(p, &v) {
			return
		}
		text := stripText(v.Text, studioChatRunes, false)
		if text == "" {
			return
		}
		r.chatSeq++
		cm := studioChat{ID: r.chatSeq, From: m.name, Text: text, At: nowMs}
		r.chat = append(r.chat, cm)
		if len(r.chat) > studioMaxChat {
			r.chat = r.chat[len(r.chat)-studioMaxChat:]
		}
		r.broadcastLocked("chat", cm)

	case "queue":
		r.queueLocked(m, p, nowMs)

	case "take":
		var v struct {
			Op string `json:"op"`
			ID string `json:"id"`
		}
		if !m.bMisc.allow() || !decodeStrict(p, &v) || v.Op != "remove" {
			return
		}
		it := studioStore.get(v.ID)
		if it == nil || it.Room != r.code || (it.Owner != m.name && m.role != roleHost) {
			return
		}
		r.removeItemLocked(it.ID)
		r.syncLocked()

	case "publish":
		// The owner proposes. Publishing needs EVERY contributor's explicit yes.
		var v struct {
			ID string `json:"id"`
		}
		if !m.bMisc.allow() || !decodeStrict(p, &v) {
			return
		}
		it := studioStore.get(v.ID)
		if it == nil || it.Room != r.code || it.Owner != m.name {
			return
		}
		if cur, _ := studioStore.view(v.ID); cur.Published {
			return
		}
		seen := map[string]bool{it.Owner: true}
		who := []string{it.Owner}
		for t := 0; t < studioTracks; t++ {
			for s := 0; s < studioSteps; s++ {
				if o := r.grid[t][s]; o != "" && o != "·" && !seen[o] {
					seen[o] = true
					who = append(who, o)
				}
			}
		}
		for _, n := range r.notes {
			if n.By != "" && !seen[n.By] {
				seen[n.By] = true
				who = append(who, n.By)
			}
		}
		sort.Strings(who)
		studioStore.mu.Lock()
		it.Contributors = who
		it.Consent = map[string]bool{it.Owner: true}
		studioStore.mu.Unlock()
		r.maybePublishLocked(it)
		r.syncLocked()

	case "consent":
		var v struct {
			ID string `json:"id"`
			OK bool   `json:"ok"`
		}
		if !m.bMisc.allow() || !decodeStrict(p, &v) {
			return
		}
		it := studioStore.get(v.ID)
		if it == nil || it.Room != r.code {
			return
		}
		studioStore.mu.Lock()
		listed := false
		for _, c := range it.Contributors {
			if c == m.name {
				listed = true
			}
		}
		if listed {
			it.Consent[m.name] = v.OK
			if !v.OK {
				it.Published = false // any contributor can withdraw at any time
			}
		}
		studioStore.mu.Unlock()
		if listed {
			r.maybePublishLocked(it)
			r.syncLocked()
		}

	case "host":
		r.hostLocked(m, p, now)
	}
}
