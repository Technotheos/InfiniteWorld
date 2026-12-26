package main

// The math mission.

import (
	"encoding/json"
	"fmt"
	"math"
	"math/rand"
	"strconv"
	"strings"
	"time"
)

// ---------------------------------------------------------------------------
// Math sprint: same question sequence for everyone, each at their own pace.
// ---------------------------------------------------------------------------

type mathQ struct {
	text   string
	answer int
}

type mathState struct{ idx, correct, wrong int }

type mathMission struct {
	def      *MissionDef
	rng      *rand.Rand
	order    []string
	st       map[string]*mathState
	qs       []mathQ
	deadline time.Time
}

func genMath(rng *rand.Rand, n int) []mathQ {
	qs := make([]mathQ, 0, n)
	for i := 0; i < n; i++ {
		switch {
		case i < 10:
			a, b := 10+rng.Intn(40), 5+rng.Intn(30)
			if rng.Intn(2) == 0 {
				qs = append(qs, mathQ{fmt.Sprintf("%d + %d", a, b), a + b})
			} else {
				if b > a {
					a, b = b, a
				}
				qs = append(qs, mathQ{fmt.Sprintf("%d - %d", a, b), a - b})
			}
		case i < 25:
			a, b := 2+rng.Intn(11), 2+rng.Intn(11)
			qs = append(qs, mathQ{fmt.Sprintf("%d * %d", a, b), a * b})
		default:
			a, b, c := 2+rng.Intn(9), 2+rng.Intn(9), 5+rng.Intn(40)
			qs = append(qs, mathQ{fmt.Sprintf("%d * %d + %d", a, b, c), a*b + c})
		}
	}
	return qs
}

func (m *mathMission) Start(now time.Time, players []string) {
	m.order = players
	m.st = map[string]*mathState{}
	for _, p := range players {
		m.st[p] = &mathState{}
	}
	m.qs = genMath(m.rng, 60)
	m.deadline = now.Add(time.Duration(m.def.DurationMS) * time.Millisecond)
}

func (m *mathMission) Handle(name string, raw json.RawMessage, now time.Time) bool {
	var p struct {
		Op    string `json:"op"`
		Value string `json:"value"`
	}
	st := m.st[name]
	if st == nil || json.Unmarshal(raw, &p) != nil || p.Op != "answer" || len(p.Value) > 12 || st.idx >= len(m.qs) {
		return false
	}
	n, err := strconv.Atoi(strings.TrimSpace(p.Value))
	if err != nil {
		return false
	}
	if n == m.qs[st.idx].answer {
		st.correct++
		st.idx++
	} else {
		st.wrong++
	}
	return true
}

func (m *mathMission) Leave(string) {}

func (m *mathMission) Tick(now time.Time) (changed, finished bool) {
	return false, !now.Before(m.deadline)
}

func (m *mathMission) Deadline() time.Time { return m.deadline }
func (m *mathMission) Public() any         { return map[string]any{"kind": "math"} }

func (m *mathMission) Private(name string) any {
	st := m.st[name]
	if st == nil {
		return nil
	}
	q := ""
	if st.idx < len(m.qs) {
		q = m.qs[st.idx].text
	}
	return map[string]any{"q": q, "index": st.idx, "correct": st.correct, "wrong": st.wrong}
}

func (m *mathMission) Progress(name string) float64 {
	if st := m.st[name]; st != nil {
		return math.Min(1, float64(st.correct)/20)
	}
	return 0
}

func (m *mathMission) Raw() map[string]float64 {
	out := map[string]float64{}
	for _, n := range m.order {
		st := m.st[n]
		out[n] = math.Max(0, float64(st.correct*100-st.wrong*50))
	}
	return out
}

func (m *mathMission) Stats() map[string]string {
	out := map[string]string{}
	for _, n := range m.order {
		out[n] = fmt.Sprintf("%d correct · %d wrong", m.st[n].correct, m.st[n].wrong)
	}
	return out
}

func (m *mathMission) Note() string {
	return "Speed comes from pattern recognition: multiplication tables and number bonds you no longer have to think about."
}
