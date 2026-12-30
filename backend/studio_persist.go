package main

import (
	"bytes"
	"encoding/json"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
)

// ---------------------------------------------------------------------------
// Saved Studio sessions. A room that somebody has worked in is written to
// STUDIO_DATA_DIR/rooms/<code>.json. When it has been empty for a while it
// "sleeps" (leaves memory) instead of being destroyed, and wakes up when someone
// opens its code again. It also survives a server restart. Only the host's
// "close" or the owner's "delete" removes it for good.
//
//	GET  /api/studio/mine          -> the sessions you created
//	POST /api/studio/forget  code  -> delete one of them
//
// Voice, who is connected and unfinished recordings are never saved.
// ---------------------------------------------------------------------------

const (
	studioMaxSaved    = 20 // saved sessions per creator
	studioSessionDays = 90 // untouched longer than this: deleted (STUDIO_SESSION_DAYS)
)

type studioSnapshot struct {
	Code        string
	Owner       string
	Host        string
	Public      bool
	InviteOnly  bool
	Locked      bool
	FriendsOnly bool
	Invited     map[string]time.Time
	Banned      map[string]bool
	Grid        [studioTracks][studioSteps]string
	Vel         [studioTracks][studioSteps]uint8
	Kits        [studioTracks]string
	Vol         [studioTracks]uint8
	Mute        [studioTracks]bool
	Swing       int
	Notes       []studioNote
	NoteSeq     int
	Bars        int
	KeyRoot     int
	KeyScale    string
	KeyLock     bool
	Instr       [studioMelodicTracks]string
	Send        [studioChannels][2]uint8
	NVol        [studioMelodicTracks]uint8
	NMute       [studioMelodicTracks]bool
	Filter      uint8
	DlyDiv      string
	DlyFB       uint8
	BPM         int
	Offset      float64
	Playing     bool
	Queue       []studioQueueItem
	QSeq        int
	Takes       []string
	Chat        []studioChat
	ChatSeq     int
}

// writeFileAtomic never leaves a half-written file behind, even if the power goes.
func writeFileAtomic(path string, data []byte) error {
	f, err := os.CreateTemp(filepath.Dir(path), ".tmp-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name()) // no-op once renamed
	_, err = f.Write(data)
	if err == nil {
		err = f.Sync()
	}
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return err
	}
	return os.Rename(f.Name(), path)
}

func (h *studioHub) roomFile(code string) string {
	if h.saveDir == "" || !roomCodeRe.MatchString(code) {
		return ""
	}
	return filepath.Join(h.saveDir, code+".json")
}

func (h *studioHub) isSaved(code string) bool {
	p := h.roomFile(code)
	if p == "" {
		return false
	}
	_, err := os.Stat(p)
	return err == nil
}

func (h *studioHub) enablePersistence() error {
	if os.Getenv("STUDIO_PERSIST") == "off" {
		return nil
	}
	dir := filepath.Join(studioStore.root(), "rooms")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	h.saveDir = dir
	studioStore.setKeep(h.isSaved) // a saved session keeps its takes and tracks
	return nil
}

func (r *studioRoom) snapshotLocked() studioSnapshot {
	return studioSnapshot{
		Code: r.code, Owner: r.owner, Host: r.host, Public: r.public, InviteOnly: r.inviteOnly,
		Locked: r.locked, FriendsOnly: r.friendsOnly, Invited: r.invited, Banned: r.banned,
		Grid: r.grid, Vel: r.vel, Kits: r.kits, Vol: r.vol, Mute: r.mute, Swing: r.swing,
		Notes: r.notes, NoteSeq: r.noteSeq, Bars: r.bars, KeyRoot: r.keyRoot, KeyScale: r.keyScale,
		KeyLock: r.keyLock, Instr: r.instr, Send: r.send, NVol: r.nvol, NMute: r.nmute,
		Filter: r.filter, DlyDiv: r.dlyDiv, DlyFB: r.dlyFB, BPM: r.bpm, Offset: r.offset,
		Playing: r.playing, Queue: r.queue, QSeq: r.qSeq, Takes: r.takes, Chat: r.chat, ChatSeq: r.chatSeq,
	}
}

// saveLocked writes the room if it changed. A room nobody has touched is not worth keeping.
func (r *studioRoom) saveLocked() {
	p := r.hub.roomFile(r.code)
	if p == "" || r.closed || !r.touched {
		return
	}
	b, err := json.Marshal(r.snapshotLocked())
	if err != nil || bytes.Equal(b, r.saved) {
		return
	}
	if err := writeFileAtomic(p, b); err != nil {
		log.Printf("[STUDIO] could not save room: %v", err)
		return
	}
	r.saved = b
}

// sleepLocked unloads an empty room. Its file stays, so the work is still there.
func (r *studioRoom) sleepLocked() {
	r.saveLocked()
	if r.saved == nil {
		return // saving failed: stay in memory and try again on the next tick
	}
	now := time.Now()
	_ = os.Chtimes(r.hub.roomFile(r.code), now, now) // the expiry clock starts when it goes quiet
	r.closed = true
	r.asleep.Store(true)
	r.live.Store(0)
	r.producers.Store(0)
	go r.hub.forgetRoom(r)
}

func (h *studioHub) readSnapshot(code string) (studioSnapshot, []byte, bool) {
	var s studioSnapshot
	p := h.roomFile(code)
	if p == "" {
		return s, nil, false
	}
	b, err := os.ReadFile(p)
	if err != nil {
		return s, nil, false
	}
	if json.Unmarshal(b, &s) != nil || s.Code != code {
		log.Printf("[STUDIO] saved room is unreadable: %s", filepath.Base(p))
		return s, nil, false
	}
	return s, b, true
}

// wakeLocked loads a saved room back into memory. The caller holds h.mu.
func (h *studioHub) wakeLocked(code string) *studioRoom {
	s, b, ok := h.readSnapshot(code)
	if !ok || len(h.rooms) >= studioMaxRooms {
		return nil
	}
	now := time.Now()
	r := newStudioRoom(code, h, s.Owner, s.InviteOnly)
	r.owner, r.host, r.public, r.locked, r.friendsOnly = s.Owner, s.Owner, s.Public, s.Locked, s.FriendsOnly
	if s.Invited != nil {
		r.invited = s.Invited
	}
	if s.Banned != nil {
		r.banned = s.Banned
	}
	r.grid, r.vel, r.kits, r.vol, r.mute, r.swing = s.Grid, s.Vel, s.Kits, s.Vol, s.Mute, s.Swing
	r.notes, r.noteSeq, r.bars = s.Notes, s.NoteSeq, s.Bars
	r.keyRoot, r.keyScale, r.keyLock = s.KeyRoot, s.KeyScale, s.KeyLock
	r.instr, r.send, r.nvol, r.nmute = s.Instr, s.Send, s.NVol, s.NMute
	r.filter, r.dlyDiv, r.dlyFB = s.Filter, s.DlyDiv, s.DlyFB
	r.bpm, r.offset, r.epoch, r.playing = s.BPM, s.Offset, now.UnixMilli(), s.Playing
	r.queue, r.qSeq, r.takes, r.chat, r.chatSeq = s.Queue, s.QSeq, s.Takes, s.Chat, s.ChatSeq
	r.touched, r.restored, r.saved = true, true, b
	h.rooms[code] = r
	log.Printf("[STUDIO ROOM WOKE] %s", code)
	return r
}

// liveRoom is the room only if it is in memory right now (never wakes one).
func (h *studioHub) liveRoom(code string) *studioRoom {
	h.mu.Lock()
	defer h.mu.Unlock()
	if r := h.rooms[code]; r != nil && !r.asleep.Load() {
		return r
	}
	return nil
}

func (h *studioHub) forgetRoom(r *studioRoom) {
	h.mu.Lock()
	if h.rooms[r.code] == r { // it may already have been woken again
		delete(h.rooms, r.code)
	}
	h.mu.Unlock()
}

// saveAll runs every tick and once more at shutdown.
func (h *studioHub) saveAll() {
	h.mu.Lock()
	rooms := make([]*studioRoom, 0, len(h.rooms))
	for _, r := range h.rooms {
		rooms = append(rooms, r)
	}
	h.mu.Unlock()
	for _, r := range rooms {
		r.mu.Lock()
		r.saveLocked()
		r.mu.Unlock()
	}
	studioStore.save()
}

func (h *studioHub) savedCodes() []string {
	if h.saveDir == "" {
		return nil
	}
	ents, err := os.ReadDir(h.saveDir)
	if err != nil {
		return nil
	}
	var out []string
	for _, e := range ents {
		if code, ok := strings.CutSuffix(e.Name(), ".json"); ok && roomCodeRe.MatchString(code) {
			out = append(out, code)
		}
	}
	return out
}

func (h *studioHub) ownedCount(name string) int {
	n := 0
	for _, code := range h.savedCodes() {
		if s, _, ok := h.readSnapshot(code); ok && s.Owner == name {
			n++
		}
	}
	return n
}

func (h *studioHub) expireSaved(now time.Time) {
	days := studioSessionDays
	if d, err := strconv.Atoi(os.Getenv("STUDIO_SESSION_DAYS")); err == nil && d >= 1 {
		days = d
	}
	for _, code := range h.savedCodes() {
		h.mu.Lock()
		if h.rooms[code] == nil {
			p := h.roomFile(code)
			if st, err := os.Stat(p); err == nil && now.Sub(st.ModTime()) > time.Duration(days)*24*time.Hour {
				_ = os.Remove(p)
				studioStore.markRoomClosed(code)
			}
		}
		h.mu.Unlock()
	}
}

// moveKey renames a map entry, if there is one.
func moveKey[V any](m map[string]V, oldName, newName string) bool {
	v, ok := m[oldName]
	if ok {
		delete(m, oldName)
		m[newName] = v
	}
	return ok
}

// renameUser moves everything held under a name (ownership, host seat, invites,
// bans, recordings), so whoever registers the freed name inherits nothing and a
// ban cannot be escaped by renaming.
func (h *studioHub) renameUser(oldName, newName string) {
	studioStore.renameUser(oldName, newName)

	h.mu.Lock()
	defer h.mu.Unlock()
	for _, r := range h.rooms {
		r.mu.Lock()
		if r.owner == oldName {
			r.owner = newName
		}
		if r.host == oldName {
			r.host = newName
		}
		moveKey(r.invited, oldName, newName)
		moveKey(r.banned, oldName, newName)
		if m := r.members[oldName]; m != nil { // the old socket must rejoin under the new name
			if m.client != nil {
				go m.client.close()
			}
			r.forgetLocked(oldName)
			if !r.closed {
				r.syncLocked()
			}
		}
		r.saveLocked()
		r.mu.Unlock()
	}
	for _, code := range h.savedCodes() {
		if h.rooms[code] != nil {
			continue
		}
		s, _, ok := h.readSnapshot(code)
		if !ok {
			continue
		}
		changed := false
		if s.Owner == oldName {
			s.Owner, changed = newName, true
		}
		if s.Host == oldName {
			s.Host, changed = newName, true
		}
		if moveKey(s.Invited, oldName, newName) {
			changed = true
		}
		if moveKey(s.Banned, oldName, newName) {
			changed = true
		}
		if !changed {
			continue
		}
		p := h.roomFile(code)
		st, statErr := os.Stat(p)
		if b, err := json.Marshal(s); err == nil && writeFileAtomic(p, b) == nil && statErr == nil {
			_ = os.Chtimes(p, st.ModTime(), st.ModTime()) // renaming must not reset the expiry clock
		}
	}
}

func (s *studioFiles) renameUser(oldName, newName string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, it := range s.items {
		if it.Owner == oldName {
			it.Owner = newName
		}
		for i, c := range it.Contributors {
			if c == oldName {
				it.Contributors[i] = newName
			}
		}
		moveKey(it.Consent, oldName, newName)
		moveKey(it.Reporters, oldName, newName)
	}
	if n, ok := s.bytes[oldName]; ok {
		s.bytes[newName] += n
		delete(s.bytes, oldName)
	}
	if n, ok := s.count[oldName]; ok {
		s.count[newName] += n
		delete(s.count, oldName)
	}
}

func (h *studioHub) handleMine(w http.ResponseWriter, r *http.Request) {
	me := UsernameFrom(r)
	type row struct {
		Code    string `json:"code"`
		Private bool   `json:"private"`
		Updated int64  `json:"updated"`
		BPM     int    `json:"bpm"`
		Notes   int    `json:"notes"`
		Takes   int    `json:"takes"`
	}
	out := []row{}
	for _, code := range h.savedCodes() {
		s, _, ok := h.readSnapshot(code)
		if !ok || s.Owner != me {
			continue
		}
		var at int64
		if st, err := os.Stat(h.roomFile(code)); err == nil {
			at = st.ModTime().UnixMilli()
		}
		out = append(out, row{code, s.InviteOnly, at, s.BPM, len(s.Notes), len(s.Takes)})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Updated > out[j].Updated })
	writeJSON(w, http.StatusOK, map[string]any{"sessions": out})
}

func (h *studioHub) handleForgetSaved(w http.ResponseWriter, r *http.Request) {
	if !postOnly(w, r) {
		return
	}
	me := UsernameFrom(r)
	code := strings.ToUpper(strings.TrimSpace(r.PostFormValue("code")))
	s, _, ok := h.readSnapshot(code)
	if !ok || s.Owner != me {
		writeError(w, http.StatusNotFound, "Not found.")
		return
	}
	if room := h.room(code); room != nil {
		room.mu.Lock()
		room.shutdownLocked("The creator deleted this studio.")
		room.mu.Unlock()
	} else { // the dock is full, so it cannot be woken: remove the file directly
		_ = os.Remove(h.roomFile(code))
		studioStore.markRoomClosed(code)
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// ---- the takes and tracks index ---------------------------------------------

func (s *studioFiles) root() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.dir
}

func (s *studioFiles) setKeep(f func(room string) bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.keepRoom = f
}

func (s *studioFiles) save() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.dir == "" {
		return
	}
	b, err := json.Marshal(s.items)
	if err != nil || bytes.Equal(b, s.savedIndex) {
		return
	}
	if err := writeFileAtomic(filepath.Join(s.dir, "items.json"), b); err != nil {
		log.Printf("[STUDIO] could not save the audio index: %v", err)
		return
	}
	s.savedIndex = b
}

// load restores the index after a restart. Without it every stored file would look like an orphan.
func (s *studioFiles) load() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	b, err := os.ReadFile(filepath.Join(s.dir, "items.json"))
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	items := map[string]*studioItem{}
	if err := json.Unmarshal(b, &items); err != nil {
		return err // refuse to start rather than sweep away everyone's audio
	}
	s.items, s.bytes, s.count, s.savedIndex = map[string]*studioItem{}, map[string]int64{}, map[string]int{}, b
	for id, it := range items {
		if it == nil || !studioIDRe.MatchString(id) {
			continue
		}
		it.Path = filepath.Join(s.dir, "media", id+".m4a") // the data folder may have moved
		if _, err := os.Stat(it.Path); err != nil {
			continue
		}
		if it.Consent == nil {
			it.Consent = map[string]bool{}
		}
		if it.Reporters == nil {
			it.Reporters = map[string]bool{}
		}
		s.items[id] = it
		s.bytes[it.Owner] += it.Bytes
		s.count[it.Owner]++
	}
	return nil
}
