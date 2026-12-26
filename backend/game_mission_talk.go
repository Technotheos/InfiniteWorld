package main

// The talk mission.

import (
	"encoding/json"
	"fmt"
	"math/rand"
	"time"
)

// ---------------------------------------------------------------------------
// Talk: cooperative. A prompt, a conversation, and everyone must agree it is done.
// ---------------------------------------------------------------------------

type talkMission struct {
	def       *MissionDef
	rng       *rand.Rand
	order     []string
	required  map[string]bool
	done      map[string]bool
	prompt    string
	start     time.Time
	deadline  time.Time
	completed bool
	finishAt  time.Time
}

func (m *talkMission) Start(now time.Time, players []string) {
	m.order = players
	m.required = map[string]bool{}
	m.done = map[string]bool{}
	for _, p := range players {
		m.required[p] = true
	}
	m.prompt = m.def.Prompts[m.rng.Intn(len(m.def.Prompts))]
	m.start = now
	m.deadline = now.Add(time.Duration(m.def.DurationMS) * time.Millisecond)
}

func (m *talkMission) Handle(name string, raw json.RawMessage, now time.Time) bool {
	var p struct {
		Op    string `json:"op"`
		Value *bool  `json:"value"`
	}
	if !m.required[name] || json.Unmarshal(raw, &p) != nil || p.Op != "done" {
		return false
	}
	if p.Value != nil {
		m.done[name] = *p.Value
	} else {
		m.done[name] = !m.done[name]
	}
	return true
}

// Leave stops a disconnected player from blocking the group.
func (m *talkMission) Leave(name string) {
	delete(m.required, name)
	delete(m.done, name)
}

func (m *talkMission) Tick(now time.Time) (changed, finished bool) {
	if len(m.required) > 0 {
		all := true
		for n := range m.required {
			all = all && m.done[n]
		}
		if all {
			m.completed, m.finishAt = true, now
			return true, true
		}
	}
	return false, len(m.required) == 0 || !now.Before(m.deadline)
}

func (m *talkMission) Deadline() time.Time { return m.deadline }

func (m *talkMission) Public() any {
	done := []string{}
	for _, n := range m.order {
		if m.done[n] {
			done = append(done, n)
		}
	}
	return map[string]any{"kind": "talk", "prompt": m.prompt, "done": done, "total": len(m.required)}
}

func (m *talkMission) Private(name string) any {
	return map[string]any{"done": m.done[name]}
}

func (m *talkMission) Progress(name string) float64 {
	if m.done[name] {
		return 1
	}
	return 0
}

func (m *talkMission) Raw() map[string]float64 {
	out := map[string]float64{}
	for _, n := range m.order {
		if m.completed {
			out[n] = 1
		} else {
			out[n] = 0
		}
	}
	return out
}

func (m *talkMission) Stats() map[string]string {
	line := "time ran out before everyone agreed"
	if m.completed {
		line = fmt.Sprintf("completed together in %.0fs", m.finishAt.Sub(m.start).Seconds())
	}
	out := map[string]string{}
	for _, n := range m.order {
		out[n] = line
	}
	return out
}

func (m *talkMission) Note() string {
	return "Good conversations are not about winning. Asking one real question about what someone said beats any clever line."
}
