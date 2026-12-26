package main

import (
	"encoding/json"
	"fmt"
	"io"
	"time"
)

// Recording and replaying game rooms. A room is one goroutine with a seeded
// random source, so the same inputs at the same times give the same game.

// Messages that can change the game. Everything else is left out of the log.
var replayGameMsgs = map[string]bool{"ready": true, "start": true, "voice": true, "act": true, "rematch": true}

// now is the time of the input being handled.
func (r *GameRoom) now() time.Time {
	if r.at.IsZero() {
		return time.Now()
	}
	return r.at
}

// stamp fixes the time of one input. Logs hold whole milliseconds, so a recorded room uses them too.
func (r *GameRoom) stamp(t time.Time) {
	if r.rec != nil {
		t = time.UnixMilli(t.UnixMilli())
	}
	r.at = t
}

func (r *GameRoom) stateFingerprint() string {
	var parts [][]byte
	for _, n := range r.order {
		b, _ := json.Marshal(r.viewFor(r.players[n], r.at))
		parts = append(parts, b)
	}
	return fingerprint(parts...)
}

func (r *GameRoom) record(line replayLine) {
	if r.rec == nil {
		return
	}
	if !r.rec.started {
		r.rec.started = true
		r.rec.write(replayLine{Kind: "game", Map: r.def.ID, Seed: r.seed, Code: r.code, Public: r.public, Creator: r.creatorName()})
	}
	line.At, line.Hash = r.at.UnixMilli(), r.stateFingerprint()
	r.rec.write(line)
}

// apply runs one input, live or replayed, and records it if it took effect.
func (r *GameRoom) apply(ev roomEvent, at time.Time) {
	r.stamp(at)
	defer func() { r.at = time.Time{} }()
	switch ev.kind {
	case evJoin:
		r.onJoin(ev)
		if p := r.players[ev.c.name]; p != nil && p.client == ev.c {
			r.record(replayLine{Kind: evJoin, Player: ev.c.name})
		}
	case evLeave:
		current := r.playerOf(ev.c) != nil
		r.onLeave(ev.c)
		if current {
			r.record(replayLine{Kind: evLeave, Player: ev.c.name})
		}
	case evMsg:
		current := r.playerOf(ev.c) != nil
		r.onMsg(ev)
		if current && replayGameMsgs[ev.msg.Type] {
			r.record(replayLine{Kind: evMsg, Player: ev.c.name, Type: ev.msg.Type, Data: ev.msg.Payload})
		}
	}
}

// applyTick moves the clock on. Only ticks that changed something are worth keeping.
func (r *GameRoom) applyTick(at time.Time) {
	r.stamp(at)
	defer func() { r.at = time.Time{} }()
	r.tick(r.at)
	if r.urgent {
		r.record(replayLine{Kind: "tick"})
	}
}

func replayGame(lines []replayLine, out io.Writer) error {
	hub, err := NewGameHub()
	if err != nil {
		return err
	}
	head := lines[0]
	def := hub.maps[head.Map]
	if def == nil {
		return fmt.Errorf("unknown map %q", head.Map)
	}
	r := newGameRoom(head.Code, def, head.Public, head.Seed)
	r.replaying = true
	if head.Creator != "" {
		r.setCreator(head.Creator)
	}
	clients := map[string]*gameClient{}
	for i, l := range lines[1:] {
		at := time.UnixMilli(l.At)
		switch l.Kind {
		case evJoin:
			c := &gameClient{name: l.Player, room: r, send: make(chan []byte, 64), done: make(chan struct{})}
			clients[l.Player] = c
			r.apply(roomEvent{kind: evJoin, c: c, reply: make(chan error, 1)}, at)
		case evLeave, evMsg:
			c := clients[l.Player]
			if c == nil {
				return fmt.Errorf("line %d: %q was never in the room", i+2, l.Player)
			}
			r.apply(roomEvent{kind: l.Kind, c: c, msg: ClientMsg{Type: l.Type, Payload: l.Data}}, at)
		case "tick":
			r.applyTick(at)
		default:
			return fmt.Errorf("line %d: unknown kind %q", i+2, l.Kind)
		}
		r.urgent, r.dirty = false, false
		for _, c := range clients { // nobody is reading: empty the queues
			for len(c.send) > 0 {
				<-c.send
			}
		}
		r.at = at
		got := r.stateFingerprint()
		r.at = time.Time{}
		if got != l.Hash {
			fmt.Fprintf(out, "diverged at line %d: %s %s %s %s (phase now %q, mission %d)\n", i+2, l.Kind, l.Player, l.Type, l.Data, r.phase, r.idx)
			return fmt.Errorf("replay diverged")
		}
	}
	fmt.Fprintf(out, "replayed %d inputs, every state matched (phase %q)\n", len(lines)-1, r.phase)
	return nil
}
