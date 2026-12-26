package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"math/rand"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// playRandomGame drives a room with many random inputs, the same way the actor loop would.
func playRandomGame(t *testing.T, hub *GameHub, mapID string, seed int64) *GameRoom {
	t.Helper()
	def := hub.maps[mapID]
	r := newGameRoom("REPLAYTEST", def, true, seed)
	r.rec, r.replaying = newReplayLog("game"), true
	rng := rand.New(rand.NewSource(seed + 1))
	now := time.UnixMilli(1_800_000_000_000)
	n := def.MaxPlayers
	if n > 4 {
		n = 4
	}
	clients := make([]*gameClient, n)
	step := func() {
		r.urgent, r.dirty = false, false
		for _, c := range clients {
			for c != nil && len(c.send) > 0 {
				<-c.send
			}
		}
	}
	for i := range clients {
		clients[i] = &gameClient{name: fmt.Sprintf("player%d", i), room: r, send: make(chan []byte, 64), done: make(chan struct{})}
		r.apply(roomEvent{kind: evJoin, c: clients[i], reply: make(chan error, 1)}, now)
		step()
	}
	msg := func(c *gameClient, typ, body string) {
		r.apply(roomEvent{kind: evMsg, c: c, msg: ClientMsg{Type: typ, Payload: json.RawMessage(body)}}, now)
		step()
	}
	for _, c := range clients {
		msg(c, "ready", `{"ready":true}`)
	}
	ops := []string{"hit", "click", "answer", "submit", "vote", "done", "move", "pick", "buy", "ask", "scan", "look"}
	for i := 0; i < 6000 && r.phase != phaseFinished; i++ {
		now = now.Add(time.Duration(20+rng.Intn(400)) * time.Millisecond)
		r.applyTick(now)
		step()
		body := fmt.Sprintf(`{"op":%q,"value":%d,"n":%d,"i":%d,"room":%d,"slot":%d,"target":"player%d","text":"abc"}`,
			ops[rng.Intn(len(ops))], rng.Intn(20), rng.Intn(6), rng.Intn(6), rng.Intn(5), rng.Intn(5), rng.Intn(n))
		msg(clients[rng.Intn(n)], "act", body)
	}
	return r
}

func TestReplayGameEveryMap(t *testing.T) {
	t.Setenv("REPLAY_DIR", t.TempDir())
	hub, err := NewGameHub()
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range hub.order {
		for seed := int64(1); seed <= 3; seed++ {
			t.Run(fmt.Sprintf("%s/%d", id, seed), func(t *testing.T) {
				r := playRandomGame(t, hub, id, seed)
				var out bytes.Buffer
				if err := runReplayCLI([]string{"replay", r.rec.path}, &out); err != nil {
					t.Fatalf("%v\n%s", err, out.String())
				}
			})
		}
	}
}

func TestReplayNoticesADifference(t *testing.T) {
	t.Setenv("REPLAY_DIR", t.TempDir())
	hub, err := NewGameHub()
	if err != nil {
		t.Fatal(err)
	}
	r := playRandomGame(t, hub, hub.order[0], 7)
	b, err := os.ReadFile(r.rec.path)
	if err != nil {
		t.Fatal(err)
	}
	bad := filepath.Join(t.TempDir(), "bad.jsonl")
	if err := os.WriteFile(bad, bytes.Replace(b, []byte(`"p":"player0"`), []byte(`"p":"playerX"`), 1), 0o600); err != nil {
		t.Fatal(err)
	}
	var out bytes.Buffer
	if err := runReplayCLI([]string{"replay", bad}, &out); err == nil {
		t.Fatal("a changed log replayed cleanly")
	}
	if err := runReplayCLI([]string{"replay-diff", r.rec.path, bad}, &out); err == nil {
		t.Fatal("replay-diff missed the change")
	}
}

func TestReplayStudioEdits(t *testing.T) {
	t.Setenv("REPLAY_DIR", t.TempDir())
	r := newStudioRoom("REPLAYS", &studioHub{}, "host", true)
	c := &studioClient{name: "host", room: r, send: make(chan []byte, 8), done: make(chan struct{})}
	big := func() *bucket { return newBucket(1e9, 1e9) }
	r.members["host"] = &studioMember{name: "host", role: roleHost, client: c, bStep: big(), bChat: big(), bMisc: big(), bVoice: big(), bNote: big()}
	for _, m := range [][2]string{
		{"step", `{"t":0,"s":0,"on":true}`}, {"step", `{"t":1,"s":4,"on":true,"v":90}`}, {"vel", `{"t":1,"s":4,"v":40}`},
		{"swing", `{"v":60}`}, {"bpm", `{"bpm":128}`}, {"mix", `{"t":0,"vol":50}`}, {"step", `{"t":0,"s":0,"on":false}`},
		{"chat", `{"text":"not recorded"}`}, {"step", `{"t":99,"s":0,"on":true}`}, // refused: changes nothing
	} {
		r.handle(c, ClientMsg{Type: m[0], Payload: json.RawMessage(m[1])})
		for len(c.send) > 0 {
			<-c.send
		}
	}
	lines, err := readReplay(r.rec.path)
	if err != nil {
		t.Fatal(err)
	}
	for _, l := range lines {
		if l.Type == "chat" || bytes.Contains(l.Data, []byte(`"t":99`)) {
			t.Fatalf("recorded something that is not an edit: %+v", l)
		}
	}
	var out bytes.Buffer
	if err := runReplayCLI([]string{"replay", r.rec.path}, &out); err != nil {
		t.Fatalf("%v\n%s", err, out.String())
	}
}

func TestTelemetryCountsRefusalsAndSlowClients(t *testing.T) {
	old := telemetry
	telemetry = newCounterSet()
	defer func() { telemetry = old }()

	b := newBucket(0, 1).named("unit")
	b.allow()
	b.allow()
	rl := newRateLimiter(1, time.Minute).named("unit_http")
	rl.allow("k")
	rl.allow("k")
	c := &lobbyClient{send: make(chan []byte), done: make(chan struct{})}
	select {
	case <-c.done:
		t.Fatal("unexpected")
	default:
	}
	dropped("unit", c.done, &c.drop)
	dropped("unit", c.done, &c.drop)

	got := telemetry.drain()
	for _, k := range []string{"ratelimit.unit", "ratelimit.unit_http", "backpressure.unit"} {
		if got[k] != int64(1) {
			t.Errorf("%s = %v, want 1", k, got[k])
		}
	}
	if len(telemetry.drain()) != 0 {
		t.Error("a second drain must be empty")
	}
}
