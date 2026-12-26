package main

// The cipher mission.

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"math"
	"math/rand"
	"sort"
	"strings"
	"time"
)

// ---------------------------------------------------------------------------
// Cipher: decode an encoding. First to solve scores most. Teaches the concept.
// ---------------------------------------------------------------------------

var cipherBetween = 2500 * time.Millisecond

var cipherWords = map[string][]string{
	"caesar": {"firewall", "payload", "exploit", "kernel", "socket", "packet", "handshake", "gateway", "buffer", "opcode", "token", "cipher"},
	"base64": {"firewall", "payload", "gateway", "exploit", "handshake", "backdoor", "password", "network"},
	"hex":    {"kernel", "socket", "packet", "buffer", "cipher", "shell", "debug", "stack"},
	"binary": {"root", "ping", "port", "byte", "sudo", "fuzz", "bash", "hash"},
}

var cipherNotes = map[string]string{
	"caesar": "A Caesar cipher moves every letter a fixed distance. Only 25 shifts exist, so an attacker just tries them all. That is called brute force.",
	"base64": "Base64 is an encoding, not encryption. It only changes how bytes are written and anyone can reverse it. Never use it to hide secrets.",
	"hex":    "Hexadecimal writes bytes in base 16, two digits per byte. You will read it constantly in memory dumps, packet captures and hashes.",
	"binary": "Computers store text as numbers. ASCII gives each letter one byte, so 'a' is 97, which is 01100001 in binary.",
}

// cipherEncode turns a lowercase ASCII word into its challenge string.
func cipherEncode(variant, word string, shift int) string {
	switch variant {
	case "caesar":
		out := make([]byte, len(word))
		for i := 0; i < len(word); i++ {
			out[i] = 'A' + (word[i]-'a'+byte(shift))%26
		}
		return string(out)
	case "base64":
		return base64.StdEncoding.EncodeToString([]byte(word))
	case "hex", "binary":
		parts := make([]string, len(word))
		for i := 0; i < len(word); i++ {
			if variant == "hex" {
				parts[i] = fmt.Sprintf("%02x", word[i])
			} else {
				parts[i] = fmt.Sprintf("%08b", word[i])
			}
		}
		return strings.Join(parts, " ")
	}
	return ""
}

func cipherHint(variant string, shift int) string {
	switch variant {
	case "caesar":
		return fmt.Sprintf("Every letter was shifted forward by %d. Shift each one back.", shift)
	case "base64":
		return "Base64 turns every 3 bytes into 4 characters. The = at the end is padding."
	case "hex":
		return "Each pair of hex digits is one byte. For example 61 is 'a' and 62 is 'b'."
	default:
		return "Eight bits make one letter. For example 01100001 is 'a'."
	}
}

type puzzle struct{ challenge, answer, hint string }

type cipherMission struct {
	def       *MissionDef
	rng       *rand.Rand
	order     []string
	round     int
	status    string // play | between
	pz        puzzle
	start     time.Time
	endAt     time.Time
	hintShown bool
	solved    map[string]bool
	attempts  map[string]int
	raw       map[string]float64
	times     map[string][]float64
	used      map[string]bool
}

func (m *cipherMission) per() time.Duration {
	return time.Duration(m.def.DurationMS) * time.Millisecond
}

func (m *cipherMission) Start(now time.Time, players []string) {
	m.order = players
	m.raw = map[string]float64{}
	m.times = map[string][]float64{}
	m.used = map[string]bool{}
	m.newPuzzle(now)
}

func (m *cipherMission) newPuzzle(now time.Time) {
	words := cipherWords[m.def.Variant]
	word := words[m.rng.Intn(len(words))]
	for _, i := range m.rng.Perm(len(words)) {
		if !m.used[words[i]] {
			word = words[i]
			break
		}
	}
	m.used[word] = true
	shift := 3 + m.rng.Intn(11)
	m.pz = puzzle{challenge: cipherEncode(m.def.Variant, word, shift), answer: word, hint: cipherHint(m.def.Variant, shift)}
	m.status, m.start, m.endAt, m.hintShown = "play", now, now.Add(m.per()), false
	m.solved = map[string]bool{}
	m.attempts = map[string]int{}
}

func (m *cipherMission) Handle(name string, raw json.RawMessage, now time.Time) bool {
	var p struct {
		Op    string `json:"op"`
		Value string `json:"value"`
	}
	if m.status != "play" || json.Unmarshal(raw, &p) != nil || p.Op != "answer" || len(p.Value) > 64 {
		return false
	}
	known := false
	for _, n := range m.order {
		known = known || n == name
	}
	if !known || m.solved[name] || m.attempts[name] >= 8 {
		return false
	}
	m.attempts[name]++
	if strings.ToLower(strings.TrimSpace(p.Value)) == m.pz.answer {
		elapsed := now.Sub(m.start)
		frac := math.Min(1, float64(elapsed)/float64(m.per()))
		m.raw[name] += math.Max(100, 1000-900*frac) // 1000 for instant, 100 at the buzzer
		m.times[name] = append(m.times[name], elapsed.Seconds())
		m.solved[name] = true
	} else {
		m.raw[name] -= 25
	}
	return true
}

func (m *cipherMission) Leave(string) {}

func (m *cipherMission) Tick(now time.Time) (changed, finished bool) {
	switch m.status {
	case "play":
		allSolved := true
		for _, n := range m.order {
			allSolved = allSolved && m.solved[n]
		}
		if allSolved || !now.Before(m.endAt) {
			m.status, m.endAt = "between", now.Add(cipherBetween)
			return true, false
		}
		if !m.hintShown && now.Sub(m.start) >= m.per()/3 {
			m.hintShown = true
			return true, false
		}
	case "between":
		if !now.Before(m.endAt) {
			m.round++
			if m.round >= m.def.Rounds {
				return true, true
			}
			m.newPuzzle(now)
			return true, false
		}
	}
	return false, false
}

func (m *cipherMission) Deadline() time.Time { return m.endAt }

func (m *cipherMission) Public() any {
	solved := []string{} // never null on the wire
	for _, n := range m.order {
		if m.solved[n] {
			solved = append(solved, n)
		}
	}
	sort.Strings(solved)
	pub := map[string]any{"kind": "cipher", "variant": m.def.Variant, "round": m.round + 1,
		"rounds": m.def.Rounds, "status": m.status, "challenge": m.pz.challenge, "solved": solved}
	if m.hintShown {
		pub["hint"] = m.pz.hint
	}
	if m.status == "between" {
		pub["answer"] = m.pz.answer
	}
	return pub
}

func (m *cipherMission) Private(name string) any {
	return map[string]any{"solved": m.solved[name], "attempts": m.attempts[name]}
}

func (m *cipherMission) Progress(name string) float64 {
	return float64(len(m.times[name])) / float64(m.def.Rounds)
}

func (m *cipherMission) Raw() map[string]float64 {
	out := map[string]float64{}
	for _, n := range m.order {
		out[n] = math.Max(0, m.raw[n])
	}
	return out
}

func (m *cipherMission) Stats() map[string]string {
	out := map[string]string{}
	for _, n := range m.order {
		t := m.times[n]
		if len(t) == 0 {
			out[n] = fmt.Sprintf("0/%d solved", m.def.Rounds)
			continue
		}
		sum := 0.0
		for _, v := range t {
			sum += v
		}
		out[n] = fmt.Sprintf("%d/%d solved · avg %.1fs", len(t), m.def.Rounds, sum/float64(len(t)))
	}
	return out
}

func (m *cipherMission) Note() string { return cipherNotes[m.def.Variant] }
