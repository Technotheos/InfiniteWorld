package main

// The reaction mission.

import (
	"encoding/json"
	"fmt"
	"math"
	"math/rand"
	"time"
)

// ---------------------------------------------------------------------------
// Reaction: click when the orb turns green. Server-timed.
// ---------------------------------------------------------------------------

const reactionWindow = 2500 * time.Millisecond // how long players have after "go"

// Package vars (not consts) only so tests can shorten the pauses.
var reactionBetween = 1600 * time.Millisecond // pause that shows each round's result

type reactionMission struct {
	def     *MissionDef
	rng     *rand.Rand
	order   []string
	member  map[string]bool
	round   int
	status  string // wait | go | between
	goAt    time.Time
	shown   time.Time
	endAt   time.Time
	acted   map[string]bool
	cur     map[string]int // ms; -1 false start; -2 no click
	results map[string]int
	history map[string][]int
}

func (m *reactionMission) Start(now time.Time, players []string) {
	m.order = players
	m.member = map[string]bool{}
	m.history = map[string][]int{}
	for _, p := range players {
		m.member[p] = true
	}
	m.beginRound(now)
}

func (m *reactionMission) beginRound(now time.Time) {
	delay := m.def.MinDelayMS
	if span := m.def.MaxDelayMS - m.def.MinDelayMS; span > 0 {
		delay += m.rng.Intn(span + 1)
	}
	m.status = "wait"
	m.goAt = now.Add(time.Duration(delay) * time.Millisecond)
	m.acted = map[string]bool{}
	m.cur = map[string]int{}
	m.results = nil
}

func (m *reactionMission) finishRound(now time.Time) {
	for _, n := range m.order {
		if !m.acted[n] {
			m.cur[n] = -2
		}
		m.history[n] = append(m.history[n], m.cur[n])
	}
	m.results = copyInts(m.cur)
	m.status = "between"
	m.endAt = now.Add(reactionBetween)
}

func (m *reactionMission) Handle(name string, raw json.RawMessage, now time.Time) bool {
	if !m.member[name] || m.acted[name] || parseOp(raw) != "click" {
		return false
	}
	switch m.status {
	case "wait":
		m.cur[name] = -1 // false start
	case "go":
		m.cur[name] = int(now.Sub(m.shown).Milliseconds())
	default:
		return false
	}
	m.acted[name] = true
	return true
}

func (m *reactionMission) Leave(string) {}

func (m *reactionMission) Tick(now time.Time) (changed, finished bool) {
	all := len(m.acted) >= len(m.order)
	switch m.status {
	case "wait":
		if all {
			m.finishRound(now)
			return true, false
		}
		if !now.Before(m.goAt) {
			m.status, m.shown, m.endAt = "go", now, now.Add(reactionWindow)
			return true, false
		}
	case "go":
		if all || !now.Before(m.endAt) {
			m.finishRound(now)
			return true, false
		}
	case "between":
		if !now.Before(m.endAt) {
			m.round++
			if m.round >= m.def.Rounds {
				return true, true
			}
			m.beginRound(now)
			return true, false
		}
	}
	return false, false
}

func (m *reactionMission) Deadline() time.Time {
	if m.status == "go" {
		return m.endAt
	}
	return time.Time{}
}

func (m *reactionMission) Public() any {
	pub := map[string]any{"kind": "reaction", "round": m.round + 1, "rounds": m.def.Rounds, "status": m.status}
	if m.status == "between" {
		pub["results"] = m.results
	}
	return pub
}

func (m *reactionMission) Private(name string) any {
	return map[string]any{"acted": m.acted[name]}
}

func (m *reactionMission) Progress(name string) float64 {
	return float64(len(m.history[name])) / float64(m.def.Rounds)
}

func (m *reactionMission) Raw() map[string]float64 {
	out := map[string]float64{}
	for _, n := range m.order {
		sum := 0.0
		for _, rt := range m.history[n] {
			if rt >= 0 {
				sum += math.Max(0, 1000-float64(rt))
			}
		}
		out[n] = sum / float64(m.def.Rounds)
	}
	return out
}

func (m *reactionMission) Stats() map[string]string {
	out := map[string]string{}
	for _, n := range m.order {
		var valid []int
		fs := 0
		for _, rt := range m.history[n] {
			if rt >= 0 {
				valid = append(valid, rt)
			} else if rt == -1 {
				fs++
			}
		}
		line := "no valid clicks"
		if len(valid) > 0 {
			sum, best := 0, valid[0]
			for _, v := range valid {
				sum += v
				if v < best {
					best = v
				}
			}
			line = fmt.Sprintf("avg %d ms · best %d ms", sum/len(valid), best)
		}
		if fs > 0 {
			line += fmt.Sprintf(" · %d false start", fs)
			if fs > 1 {
				line += "s"
			}
		}
		out[n] = line
	}
	return out
}

func (m *reactionMission) Note() string {
	return "Most people react in 200-300 ms. Guessing early is punished, so the skill is staying calm and watching."
}
