package main

// Moving through the phases, scoring and explaining the result.

import (
	"fmt"
	"time"
)

func (m *mysteryMission) advance(now time.Time) {
	d := time.Duration(m.def.DurationMS) * time.Millisecond
	switch m.phase {
	case "intro":
		m.phase, m.phaseEnd = "alibi", now.Add(d*8/10)
	case "alibi":
		m.phase, m.phaseEnd = "investigate", now.Add(d)
	case "investigate":
		m.phase, m.phaseEnd = "interrogate", now.Add(d)
	case "interrogate":
		m.phase, m.phaseEnd = "vote", now.Add(mysteryVote)
	case "vote":
		m.finalize()
		m.phase, m.phaseEnd = "unmask", now.Add(mysteryUnmask)
	}
}

// finalize counts the votes and scores everybody. It runs once.
func (m *mysteryMission) finalize() {
	if m.final != nil {
		return
	}
	c := m.c
	counts := map[string]int{}
	for voter, target := range m.votes {
		if containsStr(m.order, voter) {
			counts[target]++
		}
	}
	best, accused, tie := 0, "", false
	for _, n := range m.order {
		switch v := counts[n]; {
		case v > best:
			best, accused, tie = v, n, false
		case v == best && v > 0:
			tie = true
		}
	}
	if tie {
		accused = ""
	}
	m.accused = accused
	m.caught = accused != "" && accused == c.culprit

	m.final = map[string]float64{}
	m.stats = map[string]string{}
	for _, n := range m.order {
		role := c.roles[n]
		vote := m.votes[n]
		v := 0.0
		line := ""
		switch role {
		case "culprit":
			fooled := 0
			for voter, target := range m.votes {
				if voter != n && target != n && containsStr(m.order, voter) {
					fooled++
				}
			}
			if m.caught {
				v = 150 + 100*float64(fooled)
				line = fmt.Sprintf("Culprit · caught, but fooled %d", fooled)
			} else {
				v = 900 + 50*float64(fooled)
				line = fmt.Sprintf("Culprit · got away, fooled %d", fooled)
			}
		case "trickster":
			if accused != "" && !m.caught {
				v = 700
				line = "Trickster · the wrong person was accused"
			} else {
				v = 200
				line = "Trickster · the culprit was caught"
			}
		default:
			if m.caught {
				v = 500
			} else {
				v = 100
			}
			right := vote == c.culprit && vote != ""
			if right {
				v += 300
			}
			sharp := m.sharp[n]
			if sharp > 2 {
				sharp = 2
			}
			v += 100 * float64(sharp)
			if role == "detective" && m.exposed {
				v += 100
			}
			if role == "witness" {
				for _, t := range m.tips {
					if t.Author == n && t.True {
						v += 100
					}
				}
			}
			verdict := "missed"
			if right {
				verdict = "spotted the culprit"
			}
			line = fmt.Sprintf("%s · %s", mysteryRoleLabel[role], verdict)
		}
		m.final[n] = v
		m.stats[n] = line
	}
	m.note = m.theme.Lesson + " " + m.explain()
}

func (m *mysteryMission) explain() string {
	c, th := m.c, m.theme
	k := c.crimeSlot
	if len(c.falseWith) == 0 {
		return fmt.Sprintf("%s was in the %s at %s.", c.culprit, th.Rooms[0], th.Slots[k])
	}
	who := "Both of them"
	if len(c.falseWith) == 1 {
		who = "They"
	}
	return fmt.Sprintf("Here, %s was really in the %s at %s, but their testimony put them in the %s with %s. %s said they were elsewhere. Those are independent statements, and two honest voices outweigh one self-serving claim.",
		c.culprit, th.Rooms[0], th.Slots[k], th.Rooms[c.falseRoom], joinNames(c.falseWith), who)
}

func (m *mysteryMission) Deadline() time.Time { return m.phaseEnd }
