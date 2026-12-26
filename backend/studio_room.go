package main

import (
	"errors"
	"sync"
	"sync/atomic"
	"time"
)

// ---------------------------------------------------------------------------
// A studio room. The SERVER holds the one true sequencer, transport and queue.
// Clients send intentions ("put a pad here"); the server checks who they are,
// what role they hold and whether the message is well formed, then applies it
// and tells everybody. Nothing a client says about someone else is believed.
//
// Wire protocol (same envelope as the game rooms):
//
//	client -> server  {"type": ..., "payload": {...}}   (payloads are decoded strictly:
//	                                                     unknown fields are rejected)
//	ping{t} step{t,s,on,v?} vel{t,s,v} kit{t,id} mix{t,vol?,mute?} swing{v}
//	bpm{bpm} transport{playing} clear{} rec{state}
//	voice{on,mic,cam} rtc{to,kind,sdp} chat{text} queue{op,src,id} take{op,id}
//	consent{id,ok} publish{id} host{op,name,on,force}
//	note_add note_move note_resize note_vel note_del note_clear key instr bars send nmix fx   (see studio_notes.go)
//
//	server -> client  hello state step vel kit mix swing take take_gone chat pong rtc error closing kicked
//	                  and the note_* / key / instr / send / nmix / fx broadcasts
//
// Roles: host (one), producer (edits the grid, records, queues tracks),
// listener (hears everything, can chat and ask questions, changes nothing).
// ---------------------------------------------------------------------------

const (
	studioTracks       = 8
	studioSteps        = 16
	studioMinSwing     = 50 // percent: 50 is straight 16ths, 66 is triplet feel, 75 is the most the grid allows
	studioMaxSwing     = 75
	studioDefaultVol   = 80 // per-track fader, 0..100
	studioMaxMembers   = 12
	studioMaxProducers = 8
	studioMinBPM       = 60
	studioMaxBPM       = 180
	studioDefaultBPM   = 90
	studioMaxFrame     = 16384
	studioMaxQueue     = 20
	studioMaxChat      = 30
	studioChatRunes    = 160
	studioMaxInvites   = 24
	studioRecMax       = 200 * time.Second // a "recording" flag nobody ends clears itself
	studioReadyMax     = 20 * time.Minute  // "recorded, not yet transmitted" is held this long
	studioEmptyGrace   = 15 * time.Minute  // nobody connected: closed after this
	studioHeldGrace    = 60 * time.Minute  // ...or this, while someone still has an untransmitted take
	studioHostAbsent   = 90 * time.Second  // host gone this long: the longest-serving producer takes over
	studioMemberGone   = 5 * time.Minute   // a disconnected non-recording member is forgotten
	studioTick         = time.Second
)

// studioKitIDs is the allowlist of drum kits. The files live in the frontend's public/studio-kits/<id>/
// (rendered by frontend/scripts/make-kits.py); the id is only ever used as a map key here, never as a path.
var studioKitIDs = map[string]bool{"boombap": true, "trap": true, "house": true, "lofi": true}

const studioDefaultKit = "boombap"

// studioDrumTrack reports whether a track plays sampled drums (and so can have a kit).
// Tracks 5 and 6 are the bass and lead synths.
func studioDrumTrack(t int) bool { return t >= 0 && t < studioTracks && t != 5 && t != 6 }

// studioDefaultVel is the velocity a pad gets when it is placed without one. Off-beat hats start
// quieter, which keeps the dynamics the sequencer always had.
func studioDefaultVel(t, s int) uint8 {
	if t == 3 && s%4 != 0 {
		return 72
	}
	return 100
}

const (
	roleHost     = "host"
	roleProducer = "producer"
	roleListener = "listener"
)

var studioHouseTracks = map[string]string{
	"nebula-drift":   "Nebula Drift",
	"ion-storm":      "Ion Storm",
	"orbital-lounge": "Orbital Lounge",
	"cargo-bay-funk": "Cargo Bay Funk",
	"pulsar-run":     "Pulsar Run",
	"deep-field":     "Deep Field",
}

var errStudioClosed = errors.New("this studio has closed")

type studioMember struct {
	name      string
	role      string
	color     int
	client    *studioClient
	rec       string // idle | recording | ready
	recSince  time.Time
	startBeat int // quantised beat the current/last recording began on
	voiceOn   bool
	mic, cam  bool
	muted     bool // host-muted
	joinedAt  time.Time
	lostAt    time.Time
	bStep     *bucket
	bChat     *bucket
	bMisc     *bucket
	bVoice    *bucket
	bNote     *bucket // chords and arpeggios: one message can carry up to studioMaxNoteBatch notes
}

type studioQueueItem struct {
	ID    string `json:"id"`
	Src   string `json:"src"` // "house:<id>" or "track:<item id>"
	Title string `json:"title"`
	By    string `json:"by"`
}

type studioPlaying struct {
	ID    string `json:"id"`
	Src   string `json:"src"`
	Title string `json:"title"`
	By    string `json:"by"`
	Since int64  `json:"since"` // server unix ms: clients seek to now-since
	Len   int64  `json:"len"`   // ms until the next track starts by itself
}

type studioChat struct {
	ID   int    `json:"id"`
	From string `json:"from"`
	Text string `json:"text"`
	At   int64  `json:"at"`
}

type studioRoom struct {
	mu   sync.Mutex
	code string
	hub  *studioHub

	host        string
	public      bool
	inviteOnly  bool
	locked      bool
	friendsOnly bool
	members     map[string]*studioMember
	order       []string
	invited     map[string]time.Time
	banned      map[string]bool
	nextColor   int

	grid  [studioTracks][studioSteps]string
	vel   [studioTracks][studioSteps]uint8 // 1..127 where a pad is on, else 0
	kits  [studioTracks]string             // kit id per drum track, "" for the synth tracks
	vol   [studioTracks]uint8              // fader 0..100
	mute  [studioTracks]bool
	swing int // percent, studioMinSwing..studioMaxSwing

	// Phase 2A: the melody core (see studio_notes.go)
	notes    []studioNote
	noteSeq  int
	bars     int // pattern length, studioMinBars..studioMaxBars; the drum grid repeats every bar under it
	keyRoot  int
	keyScale string
	keyLock  bool
	instr    [studioMelodicTracks]string
	send     [studioChannels][2]uint8 // reverb and delay send per channel (8 grid tracks, then 3 melodic), 0..100
	nvol     [studioMelodicTracks]uint8
	nmute    [studioMelodicTracks]bool
	filter   uint8 // master filter sweep, 100 = wide open
	dlyDiv   string
	dlyFB    uint8
	bpm      int
	epoch    int64   // server unix ms the current tempo segment began
	offset   float64 // beat position at epoch
	playing  bool

	queue    []studioQueueItem
	playingQ *studioPlaying
	qSeq     int
	takes    []string // item ids, oldest first
	chat     []studioChat
	chatSeq  int

	// saved sessions (studio_persist.go)
	owner    string // who created it; "" when saving is off
	touched  bool   // somebody worked in it, so it is worth keeping
	restored bool   // woken from disk and the owner has not come back yet
	saved    []byte // the last snapshot written
	asleep   atomic.Bool

	rec *replayLog // nil unless REPLAY_DIR is set (replay_studio.go)

	closed     bool
	emptySince time.Time
	live       atomic.Int32 // connected people (for the doorway counter)
	producers  atomic.Int32 // connected host + producers
	quiet      atomic.Bool  // private: not counted on the doorway
}

func newStudioRoom(code string, hub *studioHub, host string, private bool) *studioRoom {
	now := time.Now()
	r := &studioRoom{
		rec:  newReplayLog("studio"),
		code: code, hub: hub, host: host, public: !private, inviteOnly: private,
		members: map[string]*studioMember{}, invited: map[string]time.Time{}, banned: map[string]bool{},
		bpm: studioDefaultBPM, epoch: now.UnixMilli(), playing: true, emptySince: now,
	}
	r.quiet.Store(private)
	r.swing = studioMinSwing
	r.initMusic()
	for t := 0; t < studioTracks; t++ {
		r.vol[t] = studioDefaultVol
		if studioDrumTrack(t) {
			r.kits[t] = studioDefaultKit
		}
	}
	// A starter groove so the first person in sees pads flare right away. It belongs to nobody.
	for _, s := range []int{0, 4, 8, 12} {
		r.setPad(0, s, "·", studioDefaultVel(0, s))
	}
	for _, s := range []int{4, 12} {
		r.setPad(1, s, "·", studioDefaultVel(1, s))
	}
	for _, s := range []int{2, 6, 10, 14} {
		r.setPad(3, s, "·", studioDefaultVel(3, s))
	}
	return r
}

// setPad puts a pad on (owner != "") or off, keeping the velocity grid in step with the owner grid.
func (r *studioRoom) setPad(t, s int, owner string, vel uint8) {
	r.grid[t][s] = owner
	if owner == "" {
		r.vel[t][s] = 0
	} else {
		r.vel[t][s] = vel
	}
}

// ---- clock ------------------------------------------------------------------

// beatAt is the one shared musical clock. Everyone derives it from the same
// (epoch, offset, bpm) and their own measured offset to the server clock.
func (r *studioRoom) beatAt(nowMs int64) float64 {
	if !r.playing {
		return r.offset
	}
	return r.offset + float64(nowMs-r.epoch)*float64(r.bpm)/60000.0
}

func (r *studioRoom) rebase(nowMs int64) {
	r.offset = r.beatAt(nowMs)
	r.epoch = nowMs
}
