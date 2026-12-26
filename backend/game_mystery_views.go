package main

// What each player is shown. Secrets must not leak from here.

import (
	"sort"
)

func (m *mysteryMission) Public() any {
	c, th := m.c, m.theme
	suspects := make([]mySuspect, 0, len(m.order))
	for _, n := range m.order {
		suspects = append(suspects, mySuspect{Name: n, Coat: c.coat[n], Job: c.job[n]})
	}
	voted := []string{}
	for _, n := range m.order {
		if _, ok := m.votes[n]; ok {
			voted = append(voted, n)
		}
	}
	sort.Strings(voted)
	tips := make([]map[string]any, 0, len(m.tips))
	for _, t := range m.tips {
		tips = append(tips, map[string]any{"id": t.ID, "coat": t.Coat, "text": t.Text})
	}
	pub := map[string]any{
		"kind": "mystery", "phase": m.phase, "theme": th.Key, "title": th.Title,
		"setting": th.Setting, "crime": th.Crime, "rooms": th.Rooms, "slots": th.Slots,
		"coats": mysteryCoats, "jobs": th.Jobs, "crime_slot": c.crimeSlot,
		"suspects": suspects, "voted": voted, "tips": tips, "feed": m.feed, "verified": m.verified,
	}
	if m.phase != "intro" {
		pub["claims"] = c.claims
	}
	if m.phase == "unmask" {
		votes := map[string]string{}
		for k, v := range m.votes {
			votes[k] = v
		}
		pub["unmask"] = map[string]any{
			"culprit": c.culprit, "accused": m.accused, "caught": m.caught, "roles": c.roles,
			"truth": c.loc, "votes": votes, "why": m.explain(), "lesson": th.Lesson,
		}
	}
	return pub
}

func (m *mysteryMission) Private(name string) any {
	role, ok := m.c.roles[name]
	if !ok || !m.member[name] {
		return nil
	}
	log := m.inqLog[name]
	if log == nil {
		log = []string{}
	}
	out := map[string]any{
		"role": role, "inquiries": m.inqLeft[name], "log": log, "press": m.pressLeft[name],
		"verify": m.verifyLeft[name], "tip_used": m.tipPosted[name], "vote": m.votes[name],
	}
	switch role {
	case "culprit":
		out["truth"] = m.c.loc[name] // the culprit knows where they really were
	case "witness":
		out["saw"] = m.c.coat[m.c.culprit]
	}
	return out
}

func (m *mysteryMission) Progress(name string) float64 {
	switch m.phase {
	case "intro":
		return 0
	case "alibi":
		return 0.2
	case "investigate":
		return 0.4
	case "interrogate":
		return 0.6
	case "vote":
		if _, ok := m.votes[name]; ok {
			return 1
		}
		return 0.8
	}
	return 1
}

func (m *mysteryMission) Raw() map[string]float64 {
	m.finalize()
	return m.final
}

func (m *mysteryMission) Stats() map[string]string {
	m.finalize()
	return m.stats
}

func (m *mysteryMission) Note() string {
	m.finalize()
	return m.note
}
