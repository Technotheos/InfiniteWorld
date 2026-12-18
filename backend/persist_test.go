package main

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

func persistHub(t *testing.T) *studioHub {
	t.Helper()
	h := &studioHub{rooms: map[string]*studioRoom{}, nonces: map[string]time.Time{}, saveDir: t.TempDir()}
	return h
}

// A room somebody worked in sleeps when empty, wakes with everything in it, and the creator gets the console back.
func TestStudioSessionSurvivesSleepAndRestart(t *testing.T) {
	h := persistHub(t)
	r := newStudioRoom("ABCDE12345", h, "alice", false)
	r.owner = "alice"
	h.rooms[r.code] = r
	cs := map[string]*studioClient{"alice": {name: "alice", room: r, send: make(chan []byte, 64), done: make(chan struct{})}}
	if err := r.join(cs["alice"], func() bool { return false }); err != nil {
		t.Fatal(err)
	}
	r.handle(cs["alice"], msg("step", map[string]any{"t": 2, "s": 5, "on": true, "v": 99}))
	r.handle(cs["alice"], msg("chat", map[string]any{"text": "hello"}))
	r.leave(cs["alice"])

	r.mu.Lock()
	r.emptySince = time.Now().Add(-time.Hour)
	r.mu.Unlock()
	r.tick(time.Now())
	if !r.asleep.Load() {
		t.Fatal("an empty room that was worked in must sleep, not be destroyed")
	}
	time.Sleep(50 * time.Millisecond) // forgetRoom runs in a goroutine
	if !h.isSaved("ABCDE12345") {
		t.Fatal("no file on disk")
	}

	w := h.room("ABCDE12345") // a new "process" would do exactly this
	if w == nil || w == r {
		t.Fatal("expected the room to wake as a fresh object")
	}
	if w.grid[2][5] != "alice" || w.vel[2][5] != 99 || len(w.chat) != 1 {
		t.Fatalf("work was lost: %q vel=%d chat=%d", w.grid[2][5], w.vel[2][5], len(w.chat))
	}
	// Someone else arrives first and is made host; the creator then takes it back.
	bob := &studioClient{name: "bob", room: w, send: make(chan []byte, 64), done: make(chan struct{})}
	if err := w.join(bob, func() bool { return false }); err != nil {
		t.Fatalf("a public saved room admits others: %v", err)
	}
	a2 := &studioClient{name: "alice", room: w, send: make(chan []byte, 64), done: make(chan struct{})}
	if err := w.join(a2, func() bool { return false }); err != nil {
		t.Fatal(err)
	}
	if w.host != "alice" {
		t.Fatalf("creator should be host again, got %s", w.host)
	}
}

func TestUntouchedRoomIsNotKept(t *testing.T) {
	h := persistHub(t)
	r := newStudioRoom("ZZZZZ11111", h, "alice", false)
	r.owner = "alice"
	h.rooms[r.code] = r
	r.emptySince = time.Now().Add(-time.Hour)
	r.tick(time.Now())
	if h.isSaved(r.code) || !r.closed {
		t.Fatal("a room nobody touched should simply close")
	}
}

func TestHostCloseDeletesSavedRoom(t *testing.T) {
	h := persistHub(t)
	r := newStudioRoom("CLOSE22222", h, "alice", false)
	r.owner, r.touched = "alice", true
	h.rooms[r.code] = r
	r.mu.Lock()
	r.saveLocked()
	r.mu.Unlock()
	if !h.isSaved(r.code) {
		t.Fatal("not saved")
	}
	r.mu.Lock()
	r.shutdownLocked("bye")
	r.mu.Unlock()
	if h.isSaved(r.code) {
		t.Fatal("closing on purpose must delete the saved copy")
	}
}

func TestAudioIndexSurvivesRestart(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("STUDIO_DATA_DIR", dir)
	if err := initStudioStorage(); err != nil {
		t.Fatal(err)
	}
	p := filepath.Join(dir, "media", "0123456789abcdef0123456789abcdef.m4a")
	os.WriteFile(p, []byte("x"), 0o600)
	studioStore.mu.Lock()
	studioStore.items = map[string]*studioItem{"0123456789abcdef0123456789abcdef": {ID: "0123456789abcdef0123456789abcdef", Owner: "alice", Room: "R", Bytes: 1, Path: p}}
	studioStore.mu.Unlock()
	studioStore.save()
	studioStore.mu.Lock()
	studioStore.items, studioStore.bytes, studioStore.count = map[string]*studioItem{}, map[string]int64{}, map[string]int{}
	studioStore.mu.Unlock()
	if err := studioStore.load(); err != nil {
		t.Fatal(err)
	}
	if _, ok := studioStore.view("0123456789abcdef0123456789abcdef"); !ok || studioStore.count["alice"] != 1 {
		t.Fatal("index was not restored")
	}
	studioStore.setKeep(nil)
	studioStore.mu.Lock()
	studioStore.items, studioStore.bytes, studioStore.count, studioStore.savedIndex = map[string]*studioItem{}, map[string]int64{}, map[string]int{}, nil
	studioStore.mu.Unlock()
}

// The library re-encodes a real file (M4A included) and refuses junk.
func TestLibraryEncodesSongsAndRejectsJunk(t *testing.T) {
	ff, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Skip("no ffmpeg")
	}
	t.Setenv("STUDIO_AV", "off")
	t.Setenv("STUDIO_NETNS", "off")
	initStudioTools()
	dir := t.TempDir()
	l, err := openSongLibrary(dir)
	if err != nil {
		t.Fatal(err)
	}
	m4a := filepath.Join(dir, "in.m4a")
	if out, err := exec.Command(ff, "-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-c:a", "aac", m4a).CombinedOutput(); err != nil {
		t.Fatalf("%v %s", err, out)
	}
	ms, err := l.encode(context.Background(), m4a, filepath.Join(dir, "out.m4a"))
	if err != nil || ms < 1500 || ms > 2600 {
		t.Fatalf("m4a: ms=%d err=%v", ms, err)
	}
	junk := filepath.Join(dir, "junk")
	os.WriteFile(junk, []byte("<html>not audio</html>"), 0o600)
	if _, err := l.encode(context.Background(), junk, filepath.Join(dir, "x.m4a")); err == nil {
		t.Fatal("junk accepted")
	}
}

func TestLabKeysAreAllowlisted(t *testing.T) {
	for k, want := range map[string]bool{"iw.trace.case.c1": true, "iw.missions.v1": true, "iw.teardown.v1": true, "iw.ai.backprop": true, "../x": false, "iw.session": false, "iw.trace.": false} {
		if labKeyRe.MatchString(k) != want {
			t.Errorf("%s: want %v", k, want)
		}
	}
}

func TestLibraryCoverIsReencoded(t *testing.T) {
	ff, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Skip("no ffmpeg")
	}
	t.Setenv("STUDIO_AV", "off")
	t.Setenv("STUDIO_NETNS", "off")
	t.Setenv("STUDIO_DATA_DIR", t.TempDir())
	if err := initStudioStorage(); err != nil {
		t.Fatal(err)
	}
	initStudioTools()
	dir := t.TempDir()
	l, _ := openSongLibrary(dir)
	png := filepath.Join(dir, "c.png")
	if out, err := exec.Command(ff, "-v", "error", "-f", "lavfi", "-i", "color=red:s=900x900", "-frames:v", "1", png).CombinedOutput(); err != nil {
		t.Fatalf("%v %s", err, out)
	}
	b, _ := os.ReadFile(png)
	if !l.storeCover(context.Background(), "abc", b) {
		t.Fatal("png cover rejected")
	}
	got, _ := os.ReadFile(l.coverPath("abc"))
	if len(got) < 3 || got[0] != 0xFF || got[1] != 0xD8 {
		t.Fatal("stored cover is not a JPEG we made")
	}
	if l.storeCover(context.Background(), "bad", []byte("<svg onload=alert(1)>")) {
		t.Fatal("non-image accepted")
	}
}
