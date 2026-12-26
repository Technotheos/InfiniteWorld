package main

// What a studio member is shown, and how it is sent to them.

import (
	"encoding/json"
	"sort"
	"time"
)

// ---- views ------------------------------------------------------------------

type studioMemberView struct {
	Name      string     `json:"name"`
	Role      string     `json:"role"`
	Color     int        `json:"color"`
	Connected bool       `json:"connected"`
	Rec       string     `json:"rec"`
	Muted     bool       `json:"muted"`
	Voice     *VoiceView `json:"voice,omitempty"`
}

type studioTakeView struct {
	ID        string   `json:"id"`
	By        string   `json:"by"`
	Kind      string   `json:"kind"`
	Title     string   `json:"title"`
	StartBeat int      `json:"start_beat"`
	LenBeats  int      `json:"len_beats"`
	DurMs     int      `json:"dur_ms"`
	At        int64    `json:"at"`
	Published bool     `json:"published"`
	Need      []string `json:"need,omitempty"`   // contributors who have not agreed to publish yet
	Agreed    []string `json:"agreed,omitempty"` // ...and who have
}

type studioStateView struct {
	Code        string             `json:"code"`
	You         string             `json:"you"`
	Role        string             `json:"role"`
	Host        string             `json:"host"`
	Public      bool               `json:"public"`
	InviteOnly  bool               `json:"invite_only"`
	FriendsOnly bool               `json:"friends_only"`
	Locked      bool               `json:"locked"`
	Held        bool               `json:"held"`
	HeldBy      []string           `json:"held_by"`
	BPM         int                `json:"bpm"`
	Epoch       int64              `json:"epoch"`
	Offset      float64            `json:"offset"`
	Playing     bool               `json:"playing"`
	Now         int64              `json:"now"`
	Members     []studioMemberView `json:"members"`
	Owners      []string           `json:"owners"`
	Grid        [][]int            `json:"grid"` // -1 empty, 0 starter pad, n = owners[n-1]
	Vel         [][]int            `json:"vel"`  // 0 where the pad is off, else 1..127
	Kits        []string           `json:"kits"` // per track; "" for the synth tracks
	Vol         []int              `json:"vol"`  // per track, 0..100
	Mute        []bool             `json:"mute"`
	Swing       int                `json:"swing"`
	Queue       []studioQueueItem  `json:"queue"`
	NowPlaying  *studioPlaying     `json:"now_playing,omitempty"`
	Takes       []studioTakeView   `json:"takes"`
	Chat        []studioChat       `json:"chat"`
	Invited     []string           `json:"invited,omitempty"` // host only
	Tracks      int                `json:"tracks"`
	Steps       int                `json:"steps"`

	Bars   int           `json:"bars"`
	Key    studioRoomKey `json:"key"`
	Notes  []studioNote  `json:"notes"`
	Instr  []string      `json:"instr"` // per melodic track
	Send   [][]int       `json:"send"`  // per channel: [reverb, delay]
	NVol   []int         `json:"nvol"`  // per melodic track
	NMute  []bool        `json:"nmute"`
	Filter int           `json:"filter"` // master filter, 100 = open
	DlyDiv string        `json:"dly_div"`
	DlyFB  int           `json:"dly_fb"`
}

func (r *studioRoom) heldByLocked() []string {
	var out []string
	for _, n := range r.order {
		if m := r.members[n]; m != nil && (m.rec == "recording" || m.rec == "ready") {
			out = append(out, n)
		}
	}
	return out
}

func (r *studioRoom) takeViewLocked(it studioItem) studioTakeView {
	v := studioTakeView{ID: it.ID, By: it.Owner, Kind: it.Kind, Title: it.Title, StartBeat: it.StartBeat,
		LenBeats: it.LenBeats, DurMs: it.DurMs, At: it.CreatedAt.UnixMilli(), Published: it.Published}
	for _, c := range it.Contributors {
		if it.Consent[c] {
			v.Agreed = append(v.Agreed, c)
		} else {
			v.Need = append(v.Need, c)
		}
	}
	return v
}

func (r *studioRoom) stateLocked(me string) studioStateView {
	now := time.Now().UnixMilli()
	mm := r.members[me]
	v := studioStateView{
		Code: r.code, You: me, Host: r.host, Public: r.public && !r.inviteOnly && !r.locked,
		InviteOnly: r.inviteOnly, FriendsOnly: r.friendsOnly, Locked: r.locked,
		BPM: r.bpm, Epoch: r.epoch, Offset: r.offset, Playing: r.playing, Now: now,
		Queue: append([]studioQueueItem{}, r.queue...), NowPlaying: r.playingQ,
		Tracks: studioTracks, Steps: studioSteps,
	}
	if mm != nil {
		v.Role = mm.role
	}
	v.HeldBy = r.heldByLocked()
	if v.HeldBy == nil {
		v.HeldBy = []string{}
	}
	v.Held = len(v.HeldBy) > 0
	for _, n := range r.order {
		m := r.members[n]
		mv := studioMemberView{Name: m.name, Role: m.role, Color: m.color, Connected: m.client != nil, Rec: m.rec, Muted: m.muted}
		if m.voiceOn {
			mv.Voice = &VoiceView{On: true, Mic: m.mic && !m.muted, Cam: m.cam}
		}
		v.Members = append(v.Members, mv)
	}
	idx := map[string]int{}
	for t := 0; t < studioTracks; t++ {
		row := make([]int, studioSteps)
		for s := 0; s < studioSteps; s++ {
			o := r.grid[t][s]
			switch o {
			case "":
				row[s] = -1
			case "·":
				row[s] = 0
			default:
				i, ok := idx[o]
				if !ok {
					v.Owners = append(v.Owners, o)
					i = len(v.Owners)
					idx[o] = i
				}
				row[s] = i
			}
		}
		v.Grid = append(v.Grid, row)
		vrow := make([]int, studioSteps)
		for s := 0; s < studioSteps; s++ {
			vrow[s] = int(r.vel[t][s])
		}
		v.Vel = append(v.Vel, vrow)
		v.Kits = append(v.Kits, r.kits[t])
		v.Vol = append(v.Vol, int(r.vol[t]))
		v.Mute = append(v.Mute, r.mute[t])
	}
	v.Swing = r.swing
	r.fillMusicLocked(&v)
	if v.Owners == nil {
		v.Owners = []string{}
	}
	for _, id := range r.takes {
		if it, ok := studioStore.view(id); ok && !it.Quarantined {
			v.Takes = append(v.Takes, r.takeViewLocked(it))
		}
	}
	if v.Takes == nil {
		v.Takes = []studioTakeView{}
	}
	v.Chat = append([]studioChat{}, r.chat...)
	if me == r.host {
		for n := range r.invited {
			v.Invited = append(v.Invited, n)
		}
		sort.Strings(v.Invited)
	}
	return v
}

func (r *studioRoom) sendLocked(m *studioMember, typ string, payload any) {
	if m == nil || m.client == nil {
		return
	}
	if b, err := json.Marshal(Envelope{V: protocolVersion, Type: typ, Payload: payload}); err == nil {
		m.client.push(b)
	}
}

func (r *studioRoom) broadcastLocked(typ string, payload any) {
	b, err := json.Marshal(Envelope{V: protocolVersion, Type: typ, Payload: payload})
	if err != nil {
		return
	}
	for _, m := range r.members {
		if m.client != nil {
			m.client.push(b)
		}
	}
}

// syncLocked sends every connected member their own snapshot.
func (r *studioRoom) syncLocked() {
	for _, m := range r.members {
		if m.client != nil {
			r.sendLocked(m, "state", r.stateLocked(m.name))
		}
	}
	r.countLocked()
}

func (r *studioRoom) countLocked() {
	var live, prod int32
	for _, m := range r.members {
		if m.client != nil {
			live++
			if m.role == roleHost || m.role == roleProducer {
				prod++
			}
		}
	}
	r.live.Store(live)
	r.producers.Store(prod)
}

func (r *studioRoom) errLocked(m *studioMember, code, msg string, extra map[string]any) {
	p := map[string]any{"code": code, "message": msg}
	for k, v := range extra {
		p[k] = v
	}
	r.sendLocked(m, "error", p)
}
