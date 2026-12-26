package main

// Generating a mystery case and checking that it can be solved.

import (
	"math/rand"
	"strings"
)

// ---- the case --------------------------------------------------------------

type myClaim struct {
	Room   int      `json:"room"` // -1 when hidden
	With   []string `json:"with"`
	Hidden bool     `json:"hidden,omitempty"`
}

type mySuspect struct {
	Name string `json:"name"`
	Coat int    `json:"coat"`
	Job  int    `json:"job"`
}

type mysteryCase struct {
	theme     *mysteryTheme
	names     []string
	crimeSlot int
	culprit   string
	roles     map[string]string
	loc       map[string][]int     // the truth: room index per slot
	claims    map[string][]myClaim // what each player says (honest, except the culprit at the crime slot)
	coat      map[string]int
	job       map[string]int
	falseWith []string // innocents named in the culprit's lie who contradict it
	falseRoom int
}

func containsStr(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}

func joinNames(names []string) string {
	switch len(names) {
	case 0:
		return ""
	case 1:
		return names[0]
	}
	return strings.Join(names[:len(names)-1], ", ") + " and " + names[len(names)-1]
}

func (c *mysteryCase) truthClaim(rng *rand.Rand, p string, t int) myClaim {
	room := c.loc[p][t]
	with := []string{}
	for _, q := range c.names {
		if q != p && c.loc[q][t] == room {
			with = append(with, q)
		}
	}
	rng.Shuffle(len(with), func(i, j int) { with[i], with[j] = with[j], with[i] })
	if len(with) > 2 {
		with = with[:2]
	}
	return myClaim{Room: room, With: with}
}

func genMysteryCase(rng *rand.Rand, theme *mysteryTheme, players []string) *mysteryCase {
	n := len(players)
	slots := len(theme.Slots)
	rooms := len(theme.Rooms)
	c := &mysteryCase{
		theme: theme, names: append([]string(nil), players...),
		roles: map[string]string{}, loc: map[string][]int{}, claims: map[string][]myClaim{},
		coat: map[string]int{}, job: map[string]int{},
	}

	// roles, coats and occupations
	perm := rng.Perm(n)
	for i, idx := range perm {
		role := "suspect"
		switch {
		case i == 0:
			role = "culprit"
		case i == 1:
			role = "detective"
		case i == 2:
			role = "witness"
		case i == 3 && n >= 6:
			role = "trickster"
		}
		c.roles[players[idx]] = role
	}
	c.culprit = players[perm[0]]
	coats, jobs := rng.Perm(len(mysteryCoats)), rng.Perm(len(theme.Jobs))
	for i, p := range players {
		c.coat[p] = coats[i%len(coats)]
		c.job[p] = jobs[i%len(jobs)]
	}

	// the truth: where everybody really was
	c.crimeSlot = 1 + rng.Intn(slots-2)
	for _, p := range players {
		row := make([]int, slots)
		for t := range row {
			row[t] = 1 + rng.Intn(rooms-1) // never the scene of the crime...
		}
		c.loc[p] = row
	}
	for _, p := range players { // ...except as a red herring: some innocents visited it at another time
		if p == c.culprit {
			continue
		}
		for t := 0; t < slots; t++ {
			if t != c.crimeSlot && rng.Intn(100) < 18 {
				c.loc[p][t] = 0
			}
		}
	}
	c.loc[c.culprit][c.crimeSlot] = 0

	// honest testimony for everyone; the trickster refuses to explain one non-crime slot
	for _, p := range players {
		row := make([]myClaim, slots)
		for t := 0; t < slots; t++ {
			row[t] = c.truthClaim(rng, p, t)
		}
		if c.roles[p] == "trickster" {
			h := rng.Intn(slots - 1)
			if h >= c.crimeSlot {
				h++
			}
			row[h] = myClaim{Room: -1, With: []string{}, Hidden: true}
		}
		c.claims[p] = row
	}

	// the culprit's lie: claim to be elsewhere, in the company of two innocents who were not there
	k := c.crimeSlot
	var cands []string
	for _, p := range players {
		if p != c.culprit && !c.claims[p][k].Hidden {
			cands = append(cands, p)
		}
	}
	placed := false
	for _, v := range rng.Perm(rooms - 1) {
		r := v + 1
		var liars, honest []string
		for _, p := range cands {
			if c.loc[p][k] == r {
				honest = append(honest, p)
			} else {
				liars = append(liars, p)
			}
		}
		if len(liars) < 2 {
			continue
		}
		rng.Shuffle(len(liars), func(i, j int) { liars[i], liars[j] = liars[j], liars[i] })
		with := append([]string(nil), liars[:2]...)
		if len(honest) > 0 && rng.Intn(100) < 60 {
			with = append(with, honest[0]) // someone who really was there makes the lie more believable
		}
		rng.Shuffle(len(with), func(i, j int) { with[i], with[j] = with[j], with[i] })
		c.claims[c.culprit][k] = myClaim{Room: r, With: with}
		c.falseWith, c.falseRoom = liars[:2], r
		placed = true
		break
	}
	if !placed { // tiny groups: still lie, even if the case cannot be fully proven
		with := append([]string(nil), cands...)
		c.claims[c.culprit][k] = myClaim{Room: 1, With: with}
		c.falseWith, c.falseRoom = with, 1
	}
	return c
}

// conflicts reports whether claim a (made by x) and claim b (made by y) for the
// same slot cannot both be true: one of them puts the other person in a different room.
func conflicts(x string, a myClaim, y string, b myClaim) bool {
	if a.Hidden || b.Hidden || a.Room == b.Room {
		return false
	}
	return containsStr(a.With, y) || containsStr(b.With, x)
}

// consistentWithout reports whether everybody's testimony, except skip's, agrees.
func (c *mysteryCase) consistentWithout(skip string) bool {
	for t := range c.theme.Slots {
		for i, x := range c.names {
			if x == skip {
				continue
			}
			for _, y := range c.names[i+1:] {
				if y == skip {
					continue
				}
				if conflicts(x, c.claims[x][t], y, c.claims[y][t]) {
					return false
				}
			}
		}
	}
	return true
}

// solvable proves the case can be cracked by logic alone: assuming any one innocent
// is the liar leaves a contradiction among the others, and only the real culprit's
// removal makes the testimony consistent.
func (c *mysteryCase) solvable() bool {
	if !c.consistentWithout(c.culprit) {
		return false
	}
	for _, p := range c.names {
		if p != c.culprit && c.consistentWithout(p) {
			return false
		}
	}
	return true
}

func newMysteryCase(rng *rand.Rand, theme *mysteryTheme, players []string) *mysteryCase {
	var last *mysteryCase
	for try := 0; try < 300; try++ {
		last = genMysteryCase(rng, theme, players)
		if last.solvable() {
			return last
		}
	}
	return last
}

func (c *mysteryCase) headcount(room, slot int) int {
	n := 0
	for _, p := range c.names {
		if c.loc[p][slot] == room {
			n++
		}
	}
	return n
}
