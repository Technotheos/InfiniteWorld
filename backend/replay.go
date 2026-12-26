package main

import (
	"bufio"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"time"
)

// ---------------------------------------------------------------------------
// Replay logs: compact records of what was done in a game room or to a Studio
// song, so a bug can be played back exactly. Off unless REPLAY_DIR is set.
//
//	go run . replay <file.jsonl>                 play it again, stop at the first difference
//	go run . replay-diff <a.jsonl> <b.jsonl>     show where two logs part ways
//
// The first line describes the start; every other line is one input and a
// fingerprint of the state right after it. Chat, typing, reactions and WebRTC
// signalling are never recorded. The files hold usernames and room codes, so
// treat them like server logs (they are written readable by the server only).
// ---------------------------------------------------------------------------

const replayMaxBytes = 8 << 20 // one log stops growing here

type replayLine struct {
	Kind string `json:"k"` // game | studio (first line), snap, join, leave, msg, tick

	// header
	Map     string `json:"map,omitempty"`
	Seed    int64  `json:"seed,omitempty"`
	Code    string `json:"code,omitempty"`
	Creator string `json:"creator,omitempty"`
	Public  bool   `json:"public,omitempty"`

	At      int64           `json:"at,omitempty"` // unix ms
	Player  string          `json:"p,omitempty"`
	Role    string          `json:"role,omitempty"`
	Type    string          `json:"type,omitempty"`
	Data    json.RawMessage `json:"d,omitempty"`
	Changed []string        `json:"changed,omitempty"` // studio: which parts of the song changed
	Hash    string          `json:"h,omitempty"`
}

type replayLog struct {
	path    string
	size    int
	started bool
	last    string // studio: fingerprint of the song after the last line written
}

// newReplayLog returns nil (record nothing) unless REPLAY_DIR is set.
func newReplayLog(kind string) *replayLog {
	dir := os.Getenv("REPLAY_DIR")
	if dir == "" {
		return nil
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		log.Printf("replay: %v", err)
		return nil
	}
	var b [6]byte
	_, _ = rand.Read(b[:])
	name := fmt.Sprintf("%s-%s-%s.jsonl", kind, time.Now().UTC().Format("20060102T150405"), hex.EncodeToString(b[:]))
	return &replayLog{path: filepath.Join(dir, name)} // the name never carries a room code
}

func (l *replayLog) write(line replayLine) {
	if l == nil || l.size >= replayMaxBytes {
		return
	}
	b, err := json.Marshal(line)
	if err != nil {
		return
	}
	f, err := os.OpenFile(l.path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	if err != nil {
		log.Printf("replay: %v", err)
		return
	}
	defer f.Close()
	n, err := f.Write(append(b, '\n'))
	l.size += n
	if err != nil {
		log.Printf("replay: %v", err)
	}
}

func fingerprint(parts ...[]byte) string {
	h := sha256.New()
	for _, p := range parts {
		h.Write(p)
		h.Write([]byte{0})
	}
	return hex.EncodeToString(h.Sum(nil)[:8])
}

func readReplay(path string) ([]replayLine, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	var out []replayLine
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 64<<10), 4<<20)
	for sc.Scan() {
		var l replayLine
		if err := json.Unmarshal(sc.Bytes(), &l); err != nil {
			return nil, fmt.Errorf("line %d: %w", len(out)+1, err)
		}
		out = append(out, l)
	}
	if err := sc.Err(); err != nil {
		return nil, err
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("%s is empty", path)
	}
	return out, nil
}

// runReplayCLI handles the offline commands. It needs no database and no secrets.
func runReplayCLI(args []string, out io.Writer) error {
	switch {
	case args[0] == "replay" && len(args) == 2:
		lines, err := readReplay(args[1])
		if err != nil {
			return err
		}
		switch lines[0].Kind {
		case "game":
			return replayGame(lines, out)
		case "studio":
			return replayStudio(lines, out)
		}
		return fmt.Errorf("unknown log kind %q", lines[0].Kind)
	case args[0] == "replay-diff" && len(args) == 3:
		a, err := readReplay(args[1])
		if err != nil {
			return err
		}
		b, err := readReplay(args[2])
		if err != nil {
			return err
		}
		return diffReplays(a, b, out)
	}
	return fmt.Errorf("usage: replay <file> | replay-diff <a> <b>")
}

// diffReplays compares what happened, ignoring the clock, room codes and seeds.
func diffReplays(a, b []replayLine, out io.Writer) error {
	key := func(l replayLine) string {
		l.At, l.Code, l.Seed = 0, "", 0
		s, _ := json.Marshal(l)
		return string(s)
	}
	for i := 0; i < len(a) || i < len(b); i++ {
		if i >= len(a) || i >= len(b) || key(a[i]) != key(b[i]) {
			show := func(l []replayLine) string {
				if i >= len(l) {
					return "(log ends)"
				}
				s, _ := json.Marshal(l[i])
				return string(s)
			}
			fmt.Fprintf(out, "first difference at line %d\n  a: %s\n  b: %s\n", i+1, show(a), show(b))
			return fmt.Errorf("the logs differ")
		}
	}
	fmt.Fprintf(out, "identical: %d lines\n", len(a))
	return nil
}
