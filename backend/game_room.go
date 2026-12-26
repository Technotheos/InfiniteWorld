package main

import (
	"encoding/json"
	"errors"
	"log"
	"math"
	"math/rand"
	"sort"
	"strings"
	"sync/atomic"
	"time"
	"unicode"
)

// A GameRoom is an actor: ONE goroutine (run) owns every piece of room state.
// Other goroutines (WebSocket readers, the hub) only talk to it by sending
// events into its inbox. No locks around game state, no data races, and the
// rules of the game live in exactly one place.

const (
	gameTick       = 50 * time.Millisecond
	broadcastEvery = 200 * time.Millisecond // throttle for high-frequency updates (progress bars)
	roomIdleLimit  = 60 * time.Second       // a created room nobody joins is freed
	maxSpectators  = 20
	maxChatKeep    = 30
	maxChatRunes   = 200
	chatCooldown   = 700 * time.Millisecond
	reactCooldown  = 250 * time.Millisecond
	typingCooldown = 1500 * time.Millisecond
	voiceCooldown  = 300 * time.Millisecond
	maxSDPBytes    = 14000 // a video offer with every codec and ICE candidate is ~6-10 KB
)

// The reactions a player can tap on a chat message. Anything else is ignored.
var allowedReactions = map[string]bool{"👍": true, "😂": true, "😮": true, "🔥": true, "🎉": true, "👏": true}

var errRoomClosed = errors.New("room is closed")

const (
	evJoin  = "join"
	evLeave = "leave"
	evMsg   = "msg"
)

type roomEvent struct {
	kind  string
	c     *gameClient
	msg   ClientMsg
	reply chan error
}

type gamePlayer struct {
	name      string
	client    *gameClient // nil while disconnected mid-game
	ready     bool
	spectator bool
	score     int
	gain      int
	lastChat  time.Time
	lastReact time.Time
	lastType  time.Time
	voiceOn   bool
	mic, cam  bool
	lastVoice time.Time
}

type GameRoom struct {
	code    string
	def     *MapDef
	public  bool
	created time.Time
	inbox   chan roomEvent
	closed  chan struct{}
	onClose func()

	// Who may enter a private room (see links.go). Has its own lock; read by the WebSocket handler.
	access roomAccess

	// Readable from other goroutines (hub quick-match).
	joinable atomic.Bool
	// Connected players, for the live "N playing" counts on the portals.
	live atomic.Int32

	// Everything below is owned by run() and never touched elsewhere.
	seed      int64
	rec       *replayLog // nil unless REPLAY_DIR is set (replay_game.go)
	replaying bool       // playing a log back: nobody is really there
	at        time.Time  // when the input being handled arrived
	rng       *rand.Rand
	players   map[string]*gamePlayer
	order     []string
	host      string
	phase     string
	phaseEnd  time.Time
	idx       int
	mission   Mission
	reveal    *RevealView
	final     *FinalView
	done      []bool // per finished mission: did anyone score?
	chat      []ChatMsg
	chatSeq   int
	dirty     bool
	urgent    bool
	lastSend  time.Time
	stop      bool
}

func newGameRoom(code string, def *MapDef, public bool, seed int64) *GameRoom {
	r := &GameRoom{
		code: code, def: def, public: public, created: time.Now(),
		seed:    seed,
		inbox:   make(chan roomEvent, 256),
		closed:  make(chan struct{}),
		rng:     rand.New(rand.NewSource(seed)),
		players: make(map[string]*gamePlayer),
		phase:   phaseLobby,
		idx:     -1,
	}
	r.syncCounters()
	return r
}

// ---- called from other goroutines -----------------------------------------

func (r *GameRoom) submit(ev roomEvent) bool {
	select {
	case r.inbox <- ev:
		return true
	case <-r.closed:
		return false
	}
}

func (r *GameRoom) join(c *gameClient) error {
	reply := make(chan error, 1)
	if !r.submit(roomEvent{kind: evJoin, c: c, reply: reply}) {
		return errRoomClosed
	}
	select {
	case err := <-reply:
		return err
	case <-r.closed:
		return errRoomClosed
	case <-time.After(5 * time.Second):
		return errRoomClosed
	}
}

func (r *GameRoom) leave(c *gameClient) { r.submit(roomEvent{kind: evLeave, c: c}) }

// ---- the actor loop --------------------------------------------------------

func (r *GameRoom) run() {
	defer func() {
		for _, p := range r.players {
			if p.client != nil {
				presenceHub.ClearRoom(p.name, r.code)
				p.client.close()
			}
		}
		r.live.Store(0)
		close(r.closed)
		if r.onClose != nil {
			r.onClose()
		}
	}()
	ticker := time.NewTicker(gameTick)
	defer ticker.Stop()
	for !r.stop {
		select {
		case ev := <-r.inbox:
			r.apply(ev, time.Now())
		case <-ticker.C:
			r.applyTick(time.Now())
		}
		r.flush(time.Now())
	}
}

func (r *GameRoom) tick(now time.Time) {
	switch r.phase {
	case phaseCountdown:
		if !now.Before(r.phaseEnd) {
			r.enterBriefing(0, now)
		}
	case phaseBriefing:
		if !now.Before(r.phaseEnd) {
			r.startPlaying(now)
		}
	case phasePlaying:
		changed, fin := r.mission.Tick(now)
		if changed {
			r.urgent = true
		}
		if fin {
			r.finishMission(now)
		}
	case phaseReveal:
		if !now.Before(r.phaseEnd) {
			if r.idx+1 < len(r.def.Missions) {
				r.enterBriefing(r.idx+1, now)
			} else {
				r.finishGame()
			}
		}
	}
	if len(r.players) == 0 && now.Sub(r.created) > roomIdleLimit {
		r.stop = true
	}
}

func (r *GameRoom) flush(now time.Time) {
	if r.urgent || (r.dirty && now.Sub(r.lastSend) >= broadcastEvery) {
		r.broadcastState(now)
		r.urgent, r.dirty, r.lastSend = false, false, now
	}
}

// ---- joining and leaving ---------------------------------------------------

func (r *GameRoom) onJoin(ev roomEvent) {
	c := ev.c
	p := r.players[c.name]
	if p != nil {
		if p.client != nil && p.client != c {
			p.client.close() // same user in a new tab: the new connection wins
		}
		p.client = c
	} else {
		spectator := r.phase != phaseLobby && r.phase != phaseFinished
		if spectator && r.spectatorCount() >= maxSpectators ||
			!spectator && r.scoredCount() >= r.def.MaxPlayers {
			ev.reply <- errRoomFull
			return
		}
		p = &gamePlayer{name: c.name, client: c, spectator: spectator}
		r.players[c.name] = p
		r.order = append(r.order, c.name)
	}
	r.ensureHost()
	ev.reply <- nil

	hello := HelloView{Protocol: protocolVersion, You: c.name, Chat: append([]ChatMsg(nil), r.chat...)}
	r.sendTo(p, Envelope{V: protocolVersion, Type: "hello", Payload: hello})
	if !r.replaying {
		presenceHub.SetRoom(p.name, RoomRef{Code: r.code, Map: r.def.ID, Name: r.def.Name, Public: r.public})
	}
	r.syncCounters()
	r.urgent = true
}

func (r *GameRoom) onLeave(c *gameClient) {
	p := r.players[c.name]
	if p == nil || p.client != c {
		return // a stale connection (replaced by a newer one)
	}
	p.client = nil
	p.voiceOn, p.mic, p.cam = false, false, false
	if !r.replaying {
		presenceHub.ClearRoom(p.name, r.code)
	}
	if r.phase == phaseLobby || r.phase == phaseFinished || p.spectator || r.phase == phaseCountdown {
		delete(r.players, p.name)
		r.removeFromOrder(p.name)
	} else if r.mission != nil {
		r.mission.Leave(p.name)
	}
	r.ensureHost()
	if r.phase == phaseCountdown && r.connectedScored() < r.def.MinPlayers {
		r.phase = phaseLobby // not enough players any more: back to the lobby
	}
	if r.connectedCount() == 0 {
		r.live.Store(0)
		r.stop = true
		return
	}
	if r.phase == phaseLobby {
		r.maybeStart(r.now())
	}
	r.syncCounters()
	r.urgent = true
}

func (r *GameRoom) removeFromOrder(name string) {
	for i, n := range r.order {
		if n == name {
			r.order = append(r.order[:i], r.order[i+1:]...)
			return
		}
	}
}

func (r *GameRoom) ensureHost() {
	if p := r.players[r.host]; p != nil && p.client != nil {
		return
	}
	r.host = ""
	for _, n := range r.order {
		if p := r.players[n]; p.client != nil && !p.spectator {
			r.host = n
			return
		}
	}
}

// ---- messages from players -------------------------------------------------

func (r *GameRoom) playerOf(c *gameClient) *gamePlayer {
	if p := r.players[c.name]; p != nil && p.client == c {
		return p
	}
	return nil
}

func (r *GameRoom) onMsg(ev roomEvent) {
	p := r.playerOf(ev.c)
	if p == nil {
		return
	}
	now := r.now()
	switch ev.msg.Type {
	case "ready":
		var v struct {
			Ready bool `json:"ready"`
		}
		if r.phase != phaseLobby || p.spectator || json.Unmarshal(ev.msg.Payload, &v) != nil {
			return
		}
		p.ready = v.Ready
		r.urgent = true
		r.maybeStart(now)
	case "start":
		if r.phase == phaseLobby && p.name == r.host && r.connectedScored() >= r.def.MinPlayers {
			r.startCountdown(now)
		}
	case "chat":
		var v struct {
			Text string `json:"text"`
		}
		if json.Unmarshal(ev.msg.Payload, &v) != nil {
			return
		}
		text := cleanChat(v.Text)
		if text == "" || now.Sub(p.lastChat) < chatCooldown {
			return
		}
		p.lastChat = now
		r.chatSeq++
		msg := ChatMsg{ID: r.chatSeq, From: p.name, Text: text, At: now.UnixMilli()}
		r.chat = append(r.chat, msg)
		if len(r.chat) > maxChatKeep {
			r.chat = r.chat[len(r.chat)-maxChatKeep:]
		}
		r.broadcast(Envelope{V: protocolVersion, Type: "chat", Payload: msg})
	case "react":
		var v struct {
			ID    int    `json:"id"`
			Emoji string `json:"emoji"`
		}
		if json.Unmarshal(ev.msg.Payload, &v) != nil || !allowedReactions[v.Emoji] || now.Sub(p.lastReact) < reactCooldown {
			return
		}
		p.lastReact = now
		for i := range r.chat {
			if r.chat[i].ID != v.ID {
				continue
			}
			m := &r.chat[i]
			if m.Reacts == nil {
				m.Reacts = map[string][]string{}
			}
			names, _ := toggleName(m.Reacts[v.Emoji], p.name)
			if len(names) == 0 {
				delete(m.Reacts, v.Emoji)
			} else {
				m.Reacts[v.Emoji] = names
			}
			r.broadcast(Envelope{V: protocolVersion, Type: "react", Payload: ReactView{ID: m.ID, Emoji: v.Emoji, Names: names}})
			return
		}
	case "typing":
		if now.Sub(p.lastType) < typingCooldown {
			return
		}
		p.lastType = now
		r.broadcastExcept(p.name, Envelope{V: protocolVersion, Type: "typing", Payload: TypingView{Name: p.name}})
	case "voice":
		// Join or leave the room's voice chat, and say whether mic/camera are live (for the UI).
		var v struct {
			On  bool `json:"on"`
			Mic bool `json:"mic"`
			Cam bool `json:"cam"`
		}
		if !r.def.Voice || json.Unmarshal(ev.msg.Payload, &v) != nil || now.Sub(p.lastVoice) < voiceCooldown {
			return
		}
		p.lastVoice = now
		p.voiceOn, p.mic, p.cam = v.On, v.On && v.Mic, v.On && v.Cam
		r.urgent = true
	case "rtc":
		// WebRTC signalling: the server only relays offers/answers between people who are both
		// in the room's voice chat. The sender comes from the token, never from the message, and
		// the server never looks inside the SDP. Media flows peer to peer, not through here.
		var v struct {
			To   string `json:"to"`
			Kind string `json:"kind"`
			SDP  string `json:"sdp"`
		}
		if !r.def.Voice || !p.voiceOn || json.Unmarshal(ev.msg.Payload, &v) != nil ||
			(v.Kind != "offer" && v.Kind != "answer") || v.SDP == "" || len(v.SDP) > maxSDPBytes || v.To == p.name {
			return
		}
		if t := r.players[v.To]; t != nil && t.voiceOn && t.client != nil {
			r.sendTo(t, Envelope{V: protocolVersion, Type: "rtc", Payload: map[string]string{"from": p.name, "kind": v.Kind, "sdp": v.SDP}})
		}
	case "act":
		if r.phase == phasePlaying && !p.spectator && r.mission != nil {
			if r.mission.Handle(p.name, ev.msg.Payload, now) {
				r.dirty = true
			}
		}
	case "rematch":
		if r.phase == phaseFinished && !p.spectator {
			r.rematch()
		}
	}
}

// toggleName adds name to the list, or removes it when already there.
func toggleName(list []string, name string) (out []string, removed bool) {
	for i, n := range list {
		if n == name {
			return append(append([]string(nil), list[:i]...), list[i+1:]...), true
		}
	}
	return append(append([]string(nil), list...), name), false
}

func cleanChat(s string) string {
	var b strings.Builder
	n := 0
	for _, ch := range strings.TrimSpace(s) {
		if unicode.IsControl(ch) {
			ch = ' '
		} else if isUnsafeRune(ch, false) {
			continue // bidi overrides, zero-width characters...
		}
		b.WriteRune(ch)
		if n++; n >= maxChatRunes {
			break
		}
	}
	return strings.TrimSpace(b.String())
}

// ---- game flow -------------------------------------------------------------

func (r *GameRoom) maybeStart(now time.Time) {
	if r.phase != phaseLobby || r.connectedScored() < r.def.MinPlayers {
		return
	}
	for _, p := range r.players {
		if !p.spectator && p.client != nil && !p.ready {
			return
		}
	}
	r.startCountdown(now)
}

func (r *GameRoom) startCountdown(now time.Time) {
	for _, p := range r.players {
		p.ready, p.score, p.gain = false, 0, 0
	}
	r.done, r.final, r.reveal = nil, nil, nil
	r.phase = phaseCountdown
	r.phaseEnd = now.Add(time.Duration(r.def.CountdownMS) * time.Millisecond)
	r.syncCounters()
	r.urgent = true
}

func (r *GameRoom) enterBriefing(i int, now time.Time) {
	r.idx = i
	r.phase = phaseBriefing
	r.phaseEnd = now.Add(time.Duration(r.def.BriefingMS) * time.Millisecond)
	r.reveal = nil
	r.urgent = true
}

func (r *GameRoom) startPlaying(now time.Time) {
	m, err := newMission(&r.def.Missions[r.idx], r.rng)
	if err != nil {
		log.Printf("[room %s] cannot start mission: %v", r.code, err)
		r.stop = true
		return
	}
	for _, p := range r.players {
		p.gain = 0
	}
	m.Start(now, r.scoredNames())
	r.mission = m
	r.phase = phasePlaying
	r.urgent = true
}

// finishMission converts raw performance into 0-1000 points relative to the
// best player, so a reaction test and a typing test weigh the same.
func (r *GameRoom) finishMission(now time.Time) {
	raw := r.mission.Raw()
	best := 0.0
	for _, v := range raw {
		best = math.Max(best, v)
	}
	def := r.def.Missions[r.idx]
	rev := &RevealView{Kind: def.Kind, Title: def.Title, Note: r.mission.Note(),
		Stats: r.mission.Stats(), Points: map[string]int{}}
	for _, p := range r.players {
		if p.spectator {
			continue
		}
		pts := 0
		if v := raw[p.name]; best > 0 && v > 0 {
			pts = int(math.Round(1000 * v / best))
		}
		p.gain = pts
		p.score += pts
		rev.Points[p.name] = pts
	}
	r.done = append(r.done, best > 0)
	r.reveal = rev
	r.mission = nil
	r.phase = phaseReveal
	r.phaseEnd = now.Add(time.Duration(r.def.RevealMS) * time.Millisecond)
	r.urgent = true
}

func (r *GameRoom) finishGame() {
	var rows []RankRow
	for _, n := range r.order {
		if p := r.players[n]; !p.spectator {
			rows = append(rows, RankRow{Name: p.name, Score: p.score})
		}
	}
	sort.SliceStable(rows, func(i, j int) bool { return rows[i].Score > rows[j].Score })
	for i := range rows {
		rows[i].Place = 1
		for _, o := range rows {
			if o.Score > rows[i].Score {
				rows[i].Place++
			}
		}
	}
	won := true
	for _, d := range r.done {
		won = won && d
	}
	r.final = &FinalView{Mode: r.def.Mode, Won: won, Ranking: rows}
	r.phase = phaseFinished
	r.syncCounters()
	r.urgent = true
}

func (r *GameRoom) rematch() {
	for _, n := range append([]string(nil), r.order...) {
		p := r.players[n]
		if p.client == nil {
			delete(r.players, n)
			r.removeFromOrder(n)
			continue
		}
		p.ready, p.score, p.gain = false, 0, 0
		p.spectator = p.spectator && r.scoredCount() >= r.def.MaxPlayers
	}
	r.phase, r.idx, r.mission, r.reveal, r.final, r.done = phaseLobby, -1, nil, nil, nil, nil
	r.ensureHost()
	r.syncCounters()
	r.urgent = true
}

// ---- helpers ---------------------------------------------------------------

func (r *GameRoom) scoredCount() int {
	n := 0
	for _, p := range r.players {
		if !p.spectator {
			n++
		}
	}
	return n
}

func (r *GameRoom) spectatorCount() int { return len(r.players) - r.scoredCount() }

func (r *GameRoom) connectedCount() int {
	n := 0
	for _, p := range r.players {
		if p.client != nil {
			n++
		}
	}
	return n
}

func (r *GameRoom) connectedScored() int {
	n := 0
	for _, p := range r.players {
		if p.client != nil && !p.spectator {
			n++
		}
	}
	return n
}

func (r *GameRoom) scoredNames() []string {
	var out []string
	for _, n := range r.order {
		if p := r.players[n]; p.client != nil && !p.spectator {
			out = append(out, n)
		}
	}
	return out
}

func (r *GameRoom) syncCounters() {
	r.live.Store(int32(r.connectedCount()))
	r.joinable.Store(r.public && r.phase == phaseLobby && r.scoredCount() < r.def.MaxPlayers)
}

// ---- sending ---------------------------------------------------------------

func (r *GameRoom) sendTo(p *gamePlayer, env Envelope) {
	if p.client == nil {
		return
	}
	if data, err := json.Marshal(env); err == nil {
		p.client.push(data)
	}
}

func (r *GameRoom) broadcast(env Envelope) {
	data, err := json.Marshal(env)
	if err != nil {
		return
	}
	for _, p := range r.players {
		if p.client != nil {
			p.client.push(data)
		}
	}
}

func (r *GameRoom) broadcastExcept(skip string, env Envelope) {
	data, err := json.Marshal(env)
	if err != nil {
		return
	}
	for _, p := range r.players {
		if p.client != nil && p.name != skip {
			p.client.push(data)
		}
	}
}

func (r *GameRoom) broadcastState(now time.Time) {
	for _, p := range r.players {
		r.sendTo(p, Envelope{V: protocolVersion, Type: "state", Payload: r.viewFor(p, now)})
	}
}

func (r *GameRoom) viewFor(me *gamePlayer, now time.Time) StateView {
	v := StateView{Code: r.code, Map: r.def.Info(), Phase: r.phase, You: me.name,
		Spectate: me.spectator, Mission: r.idx, Now: now.UnixMilli(),
		Public: r.public, CanInvite: !r.public && r.creatorName() == me.name}
	playing := r.phase == phasePlaying && r.mission != nil
	for _, n := range r.order {
		p := r.players[n]
		pv := PlayerView{Name: p.name, Ready: p.ready, Connected: p.client != nil,
			Spectator: p.spectator, Host: p.name == r.host, Score: p.score, Gain: p.gain}
		if playing && !p.spectator {
			pv.Progress = r.mission.Progress(p.name)
		}
		if p.voiceOn {
			pv.Voice = &VoiceView{On: true, Mic: p.mic, Cam: p.cam}
		}
		v.Players = append(v.Players, pv)
	}
	switch r.phase {
	case phaseCountdown, phaseBriefing, phaseReveal:
		v.Deadline = r.phaseEnd.UnixMilli()
	}
	if r.idx >= 0 && r.idx < len(r.def.Missions) && r.phase != phaseLobby && r.phase != phaseCountdown && r.phase != phaseFinished {
		d := r.def.Missions[r.idx]
		v.Brief = &BriefView{Index: r.idx, Total: len(r.def.Missions), Kind: d.Kind, Title: d.Title, Brief: d.Brief}
	}
	if playing {
		v.Play = r.mission.Public()
		if !me.spectator {
			v.Private = r.mission.Private(me.name)
		}
		if dl := r.mission.Deadline(); !dl.IsZero() {
			v.Deadline = dl.UnixMilli()
		}
	}
	if r.phase == phaseReveal {
		v.Reveal = r.reveal
	}
	v.Result = r.final
	return v
}
