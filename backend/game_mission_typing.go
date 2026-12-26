package main

// The typing mission.

import (
	"encoding/json"
	"fmt"
	"math"
	"math/rand"
	"time"
)

// ---------------------------------------------------------------------------
// Typing: finish the passage; the server checks every character.
// ---------------------------------------------------------------------------

const maxTypingCPS = 22.0 // ~260 WPM: anything faster than this is pasted or scripted

var typingTexts = []string{
	"The quick packet hopped from router to router until it found the server waiting at the edge of the network.",
	"Every secure system starts with a simple rule: never trust input that you did not generate yourself.",
	"A good engineer reads the error message twice, reads the code once, and only then starts guessing.",
	"Memory is just a long street of numbered houses, and every pointer is an address written on a piece of paper.",
	"Fast hands help, but steady hands win: accuracy beats speed when the cursor is the only thing that matters.",
	"Learning to build things is slow at first, then suddenly one day the pieces start to fit together on their own.",
	"A strong password is long, unique, and boring to read, which is exactly why a machine cannot guess it quickly.",
}

type typingState struct {
	correct    int
	finished   bool
	finishedAt time.Time
}

type typingMission struct {
	def      *MissionDef
	rng      *rand.Rand
	order    []string
	st       map[string]*typingState
	text     []rune
	start    time.Time
	deadline time.Time
}

func (m *typingMission) Start(now time.Time, players []string) {
	m.order = players
	m.st = map[string]*typingState{}
	for _, p := range players {
		m.st[p] = &typingState{}
	}
	m.text = []rune(typingTexts[m.rng.Intn(len(typingTexts))])
	m.start = now
	m.deadline = now.Add(time.Duration(m.def.DurationMS) * time.Millisecond)
}

func (m *typingMission) Handle(name string, raw json.RawMessage, now time.Time) bool {
	var p struct {
		Op    string `json:"op"`
		Typed string `json:"typed"`
	}
	st := m.st[name]
	if st == nil || st.finished || json.Unmarshal(raw, &p) != nil || p.Op != "progress" {
		return false
	}
	typed := []rune(p.Typed)
	if len(typed) > len(m.text) {
		return false
	}
	// Plausibility: nobody types faster than maxTypingCPS. Reject, don't punish.
	if float64(len(typed)) > now.Sub(m.start).Seconds()*maxTypingCPS+12 {
		return false
	}
	c := 0
	for c < len(typed) && typed[c] == m.text[c] {
		c++
	}
	st.correct = c
	if c == len(m.text) {
		st.finished, st.finishedAt = true, now
	}
	return true
}

func (m *typingMission) Leave(string) {}

func (m *typingMission) Tick(now time.Time) (changed, finished bool) {
	all := true
	for _, n := range m.order {
		if !m.st[n].finished {
			all = false
		}
	}
	return false, all || !now.Before(m.deadline)
}

func (m *typingMission) Deadline() time.Time { return m.deadline }
func (m *typingMission) Public() any {
	return map[string]any{"kind": "typing", "text": string(m.text)}
}
func (m *typingMission) Private(string) any { return nil }

func (m *typingMission) Progress(name string) float64 {
	if st := m.st[name]; st != nil {
		return float64(st.correct) / float64(len(m.text))
	}
	return 0
}

func (m *typingMission) Raw() map[string]float64 {
	out := map[string]float64{}
	for _, n := range m.order {
		st := m.st[n]
		if st.finished {
			left := math.Max(0, m.deadline.Sub(st.finishedAt).Seconds())
			out[n] = float64(len(m.text)) + left*4
		} else {
			out[n] = float64(st.correct)
		}
	}
	return out
}

func (m *typingMission) Stats() map[string]string {
	out := map[string]string{}
	for _, n := range m.order {
		st := m.st[n]
		secs := float64(m.def.DurationMS) / 1000
		if st.finished {
			secs = st.finishedAt.Sub(m.start).Seconds()
		}
		wpm := 0
		if secs > 0 {
			wpm = int(math.Round(float64(st.correct) / 5 / (secs / 60)))
		}
		if st.finished {
			out[n] = fmt.Sprintf("%d WPM · finished in %.1fs", wpm, secs)
		} else {
			out[n] = fmt.Sprintf("%d WPM · %d%% typed", wpm, st.correct*100/len(m.text))
		}
	}
	return out
}

func (m *typingMission) Note() string {
	return "Typing speed is measured in words per minute (one word = 5 characters). One wrong character blocks you until you fix it, so accuracy is speed."
}
