package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"sort"
	"strings"
)

// Recording and replaying edits to a Studio song. Only messages that actually
// changed the song are written, so live rate limits cannot make a replay drift.

var replayStudioMsgs = map[string]bool{"step": true, "vel": true, "kit": true, "mix": true, "swing": true, "clear": true,
	"bpm": true, "transport": true, "note_add": true, "note_move": true, "note_resize": true, "note_vel": true, "note_del": true,
	"note_clear": true, "key": true, "instr": true, "bars": true, "send": true, "nmix": true, "fx": true}

// studioDoc is the song itself: what an edit can change, without clocks or people.
type studioDoc struct {
	Grid     [studioTracks][studioSteps]string
	Vel      [studioTracks][studioSteps]uint8
	Kits     [studioTracks]string
	Vol      [studioTracks]uint8
	Mute     [studioTracks]bool
	Swing    int
	Notes    []studioNote
	NoteSeq  int
	Bars     int
	KeyRoot  int
	KeyScale string
	KeyLock  bool
	Instr    [studioMelodicTracks]string
	Send     [studioChannels][2]uint8
	NVol     [studioMelodicTracks]uint8
	NMute    [studioMelodicTracks]bool
	Filter   uint8
	DlyDiv   string
	DlyFB    uint8
	BPM      int
	Playing  bool
}

func (r *studioRoom) docLocked() []byte {
	d := studioDoc{Grid: r.grid, Vel: r.vel, Kits: r.kits, Vol: r.vol, Mute: r.mute, Swing: r.swing, NoteSeq: r.noteSeq,
		Bars: r.bars, KeyRoot: r.keyRoot, KeyScale: r.keyScale, KeyLock: r.keyLock, Instr: r.instr, Send: r.send, NVol: r.nvol,
		NMute: r.nmute, Filter: r.filter, DlyDiv: r.dlyDiv, DlyFB: r.dlyFB, BPM: r.bpm, Playing: r.playing}
	if len(r.notes) > 0 { // "no notes" must always look the same
		d.Notes = r.notes
	}
	b, _ := json.Marshal(d)
	return b
}

func (r *studioRoom) setDocLocked(d studioDoc) {
	r.grid, r.vel, r.kits, r.vol, r.mute, r.swing = d.Grid, d.Vel, d.Kits, d.Vol, d.Mute, d.Swing
	r.notes, r.noteSeq, r.bars, r.keyRoot, r.keyScale, r.keyLock = d.Notes, d.NoteSeq, d.Bars, d.KeyRoot, d.KeyScale, d.KeyLock
	r.instr, r.send, r.nvol, r.nmute = d.Instr, d.Send, d.NVol, d.NMute
	r.filter, r.dlyDiv, r.dlyFB, r.bpm, r.playing = d.Filter, d.DlyDiv, d.DlyFB, d.BPM, d.Playing
}

func changedFields(before, after []byte) []string {
	var a, b map[string]json.RawMessage
	_ = json.Unmarshal(before, &a)
	_ = json.Unmarshal(after, &b)
	var out []string
	for k, v := range b {
		if !bytes.Equal(a[k], v) {
			out = append(out, k)
		}
	}
	sort.Strings(out)
	return out
}

// recordEditLocked writes one edit. before is the song as it was.
func (r *studioRoom) recordEditLocked(m *studioMember, msg ClientMsg, before []byte, at int64) {
	after := r.docLocked()
	if bytes.Equal(before, after) {
		return
	}
	if !r.rec.started {
		r.rec.started = true
		r.rec.write(replayLine{Kind: "studio"})
	}
	if h := fingerprint(before); h != r.rec.last { // the start, or something other than an edit changed the song
		r.rec.write(replayLine{Kind: "snap", Data: before, Hash: h})
	}
	r.rec.last = fingerprint(after)
	r.rec.write(replayLine{Kind: evMsg, At: at, Player: m.name, Role: string(m.role), Type: msg.Type, Data: msg.Payload,
		Changed: changedFields(before, after), Hash: r.rec.last})
}

func replayStudio(lines []replayLine, out io.Writer) error {
	r := newStudioRoom("REPLAY", &studioHub{}, "", true)
	r.rec = nil // never record a replay
	edits := 0
	for i, l := range lines[1:] {
		switch l.Kind {
		case "snap":
			var d studioDoc
			if err := json.Unmarshal(l.Data, &d); err != nil {
				return fmt.Errorf("line %d: %w", i+2, err)
			}
			r.setDocLocked(d)
		case evMsg:
			c := &studioClient{name: l.Player, room: r, send: make(chan []byte, 16), done: make(chan struct{})}
			unlimited := func() *bucket { return newBucket(1e9, 1e9) }
			m := &studioMember{name: l.Player, client: c, bStep: unlimited(), bChat: unlimited(), bMisc: unlimited(), bVoice: unlimited(), bNote: unlimited()}
			m.role = l.Role
			r.members[l.Player] = m
			before := r.docLocked()
			r.handle(c, ClientMsg{Type: l.Type, Payload: l.Data})
			edits++
			after := r.docLocked()
			if fingerprint(after) != l.Hash {
				fmt.Fprintf(out, "diverged at line %d: %s by %s %s\n  recorded change: %s\n  replayed change: %s\n", i+2, l.Type, l.Player, l.Data,
					strings.Join(l.Changed, ", "), strings.Join(changedFields(before, after), ", "))
				return fmt.Errorf("replay diverged")
			}
		default:
			return fmt.Errorf("line %d: unknown kind %q", i+2, l.Kind)
		}
	}
	fmt.Fprintf(out, "replayed %d edits, every version of the song matched\n", edits)
	return nil
}
