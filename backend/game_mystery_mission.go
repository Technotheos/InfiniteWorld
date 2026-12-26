package main

// The mystery mission: its state and the actions players take.

import (
	"encoding/json"
	"fmt"
	"math/rand"
	"strconv"
	"strings"
	"time"
)

// ---- the mission -----------------------------------------------------------

type myTip struct {
	ID     int
	Coat   int
	Text   string
	Author string
	True   bool
}

type myFeed struct {
	Kind   string `json:"kind"` // press | verify
	Who    string `json:"who,omitempty"`
	Target string `json:"target,omitempty"`
	Slot   int    `json:"slot"`
	Text   string `json:"text,omitempty"`
}

type mysteryMission struct {
	def    *MissionDef
	rng    *rand.Rand
	theme  *mysteryTheme
	c      *mysteryCase
	order  []string
	member map[string]bool

	phase    string // intro | alibi | investigate | interrogate | vote | unmask
	phaseEnd time.Time

	votes      map[string]string
	inqLeft    map[string]int
	inqLog     map[string][]string
	pressLeft  map[string]int
	pressed    map[string]bool
	verifyLeft map[string]int
	verified   map[string]string // "name|slot" -> ok | bad | hidden
	tipPosted  map[string]bool
	tips       []myTip
	feed       []myFeed
	sharp      map[string]int
	exposed    bool

	accused string
	caught  bool
	final   map[string]float64
	stats   map[string]string
	note    string
}

func (m *mysteryMission) Start(now time.Time, players []string) {
	m.member = map[string]bool{}
	for _, p := range players {
		m.member[p] = true
	}
	if len(players) == 0 {
		players = []string{"nobody"} // nobody is here; Tick ends the mission at once
	}
	m.order = players
	key := m.def.Variant
	if mysteryThemes[key] == nil {
		key = mysteryThemeKeys[m.rng.Intn(len(mysteryThemeKeys))]
	}
	m.theme = mysteryThemes[key]
	m.c = newMysteryCase(m.rng, m.theme, players)

	m.votes = map[string]string{}
	m.inqLeft = map[string]int{}
	m.inqLog = map[string][]string{}
	m.pressLeft = map[string]int{}
	m.pressed = map[string]bool{}
	m.verifyLeft = map[string]int{}
	m.verified = map[string]string{}
	m.tipPosted = map[string]bool{}
	m.sharp = map[string]int{}
	m.feed = []myFeed{}
	for _, p := range players {
		m.inqLeft[p] = 2
		m.pressLeft[p] = 2
		if m.c.roles[p] == "detective" {
			m.verifyLeft[p] = 1
			if len(players) >= 6 {
				m.verifyLeft[p] = 2
			}
		}
	}
	m.phase, m.phaseEnd = "intro", now.Add(mysteryIntro)
}

func (m *mysteryMission) validSlot(s int) bool { return s >= 0 && s < len(m.theme.Slots) }
func (m *mysteryMission) validRoom(r int) bool { return r >= 0 && r < len(m.theme.Rooms) }

func (m *mysteryMission) addFeed(f myFeed) {
	m.feed = append(m.feed, f)
	if len(m.feed) > 60 {
		m.feed = m.feed[len(m.feed)-60:]
	}
}

func (m *mysteryMission) randomOther(skip ...string) string {
	var pool []string
	for _, n := range m.order {
		if !containsStr(skip, n) {
			pool = append(pool, n)
		}
	}
	if len(pool) == 0 {
		return m.order[0]
	}
	return pool[m.rng.Intn(len(pool))]
}

func (m *mysteryMission) camera(room, slot int) string {
	th := m.theme
	if room == 0 {
		return fmt.Sprintf("%s at %s: no camera covers this room, so there is nothing to see.", th.Rooms[0], th.Slots[slot])
	}
	n := m.c.headcount(room, slot)
	word := "people"
	if n == 1 {
		word = "person"
	}
	return fmt.Sprintf("Camera in the %s at %s: %d %s on screen.", th.Rooms[room], th.Slots[slot], n, word)
}

func (m *mysteryMission) Handle(name string, raw json.RawMessage, now time.Time) bool {
	if !m.member[name] {
		return false
	}
	var p struct {
		Op     string `json:"op"`
		Room   int    `json:"room"`
		Slot   int    `json:"slot"`
		Target string `json:"target"`
	}
	if json.Unmarshal(raw, &p) != nil || len(p.Target) > 64 {
		return false
	}
	_, targetKnown := m.c.claims[p.Target]
	switch p.Op {
	case "inquire": // a camera reading, private to the asker (who may share it, or lie about it)
		if m.phase != "investigate" || m.inqLeft[name] <= 0 || !m.validRoom(p.Room) || !m.validSlot(p.Slot) {
			return false
		}
		m.inqLeft[name]--
		m.inqLog[name] = append(m.inqLog[name], m.camera(p.Room, p.Slot))
		return true

	case "verify": // detective only: is this claim true? the answer is public
		if m.phase != "investigate" || m.c.roles[name] != "detective" || m.verifyLeft[name] <= 0 ||
			!targetKnown || p.Target == name || !m.validSlot(p.Slot) {
			return false
		}
		key := p.Target + "|" + strconv.Itoa(p.Slot)
		if _, dup := m.verified[key]; dup {
			return false
		}
		claim := m.c.claims[p.Target][p.Slot]
		slot := m.theme.Slots[p.Slot]
		if claim.Hidden {
			m.verified[key] = "hidden"
			m.addFeed(myFeed{Kind: "verify", Target: p.Target, Slot: p.Slot,
				Text: fmt.Sprintf("The Detective could not check %s at %s: a private errand, nothing on record.", p.Target, slot)})
			return true
		}
		m.verifyLeft[name]--
		if claim.Room == m.c.loc[p.Target][p.Slot] {
			m.verified[key] = "ok"
			m.addFeed(myFeed{Kind: "verify", Target: p.Target, Slot: p.Slot,
				Text: fmt.Sprintf("VERIFIED: %s really was in the %s at %s.", p.Target, m.theme.Rooms[claim.Room], slot)})
		} else {
			m.verified[key] = "bad"
			if p.Target == m.c.culprit {
				m.exposed = true
			}
			m.addFeed(myFeed{Kind: "verify", Target: p.Target, Slot: p.Slot,
				Text: fmt.Sprintf("REFUTED: what %s said about %s is false.", p.Target, slot)})
		}
		return true

	case "tip": // anonymous tip: the witness's is true, the culprit's and trickster's are planted
		role := m.c.roles[name]
		if m.phase != "investigate" || m.tipPosted[name] || (role != "witness" && role != "culprit" && role != "trickster") {
			return false
		}
		var coat int
		truthful := false
		switch role {
		case "witness":
			coat, truthful = m.c.coat[m.c.culprit], true
		case "culprit":
			target := p.Target
			if !targetKnown || target == name {
				target = m.randomOther(name)
			}
			coat = m.c.coat[target]
		default:
			coat = m.c.coat[m.randomOther(name, m.c.culprit)]
		}
		m.tipPosted[name] = true
		m.tips = append(m.tips, myTip{ID: len(m.tips) + 1, Coat: coat, Author: name, True: truthful,
			Text: fmt.Sprintf("A figure in a %s coat was seen slipping out of the %s around %s.",
				strings.ToLower(mysteryCoats[coat]), m.theme.Rooms[0], m.theme.Slots[m.c.crimeSlot])})
		return true

	case "press": // publicly challenge someone's claim about one time slot
		if (m.phase != "alibi" && m.phase != "investigate" && m.phase != "interrogate") ||
			m.pressLeft[name] <= 0 || !targetKnown || p.Target == name || !m.validSlot(p.Slot) {
			return false
		}
		key := name + "|" + p.Target + "|" + strconv.Itoa(p.Slot)
		if m.pressed[key] {
			return false
		}
		m.pressed[key] = true
		m.pressLeft[name]--
		if p.Target == m.c.culprit && p.Slot == m.c.crimeSlot {
			m.sharp[name]++
		}
		m.addFeed(myFeed{Kind: "press", Who: name, Target: p.Target, Slot: p.Slot})
		return true

	case "vote":
		if m.phase != "vote" || !targetKnown || p.Target == name {
			return false
		}
		m.votes[name] = p.Target
		return true
	}
	return false
}

func (m *mysteryMission) Leave(name string) { delete(m.member, name) }

func (m *mysteryMission) allVoted() bool {
	for n := range m.member {
		if _, ok := m.votes[n]; !ok {
			return false
		}
	}
	return len(m.member) > 0
}

func (m *mysteryMission) Tick(now time.Time) (changed, finished bool) {
	if len(m.member) == 0 {
		m.finalize()
		return false, true
	}
	if m.phase == "vote" && m.allVoted() {
		m.advance(now)
		return true, false
	}
	if now.Before(m.phaseEnd) {
		return false, false
	}
	if m.phase == "unmask" {
		return true, true
	}
	m.advance(now)
	return true, false
}
