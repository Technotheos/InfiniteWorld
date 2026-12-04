package main

import (
	"context"
	"strings"
	"testing"
	"time"
)

func TestNextStreak(t *testing.T) {
	today := streakDay(time.Date(2026, 12, 3, 15, 0, 0, 0, time.UTC))
	yesterday := today.AddDate(0, 0, -1)
	older := today.AddDate(0, 0, -3)
	cases := []struct {
		name  string
		prev  int
		last  *time.Time
		want  int
		first bool
	}{
		{"never active", 0, nil, 1, true},
		{"same day", 4, &today, 4, false},
		{"next day", 4, &yesterday, 5, true},
		{"missed days", 9, &older, 1, true},
	}
	for _, c := range cases {
		got, first := nextStreak(c.prev, c.last, today)
		if got != c.want || first != c.first {
			t.Errorf("%s: got (%d,%v), want (%d,%v)", c.name, got, first, c.want, c.first)
		}
	}
}

// runStreakSequence is shared by the memory and PostgreSQL tests so both
// implementations are held to the same rule.
func runStreakSequence(t *testing.T, s StreakStore, user string) {
	t.Helper()
	ctx := context.Background()
	today := streakDay(time.Now())
	// Same day twice changes nothing; skipping a day restarts the streak but keeps best.
	steps := []struct {
		day              time.Time
		streak, xp, best int
	}{
		{today.AddDate(0, 0, -2), 1, 10, 1},
		{today.AddDate(0, 0, -1), 2, 20, 2},
		{today, 3, 30, 3},
		{today, 3, 30, 3},
		{today.AddDate(0, 0, 2), 1, 40, 3},
	}
	for i, st := range steps {
		got, err := s.TouchStreak(ctx, user, st.day)
		if err != nil {
			t.Fatalf("step %d: %v", i, err)
		}
		if got.Streak != st.streak || got.XP != st.xp || got.Best != st.best {
			t.Fatalf("step %d: got %+v, want streak=%d xp=%d best=%d", i, got, st.streak, st.xp, st.best)
		}
	}
	// Reading: two days after the last activity the streak shows as 0, best stays.
	info, err := s.StreakOf(ctx, user, today.AddDate(0, 0, 5))
	if err != nil {
		t.Fatal(err)
	}
	if info.Streak != 0 || info.Best != 3 || info.ActiveToday {
		t.Fatalf("stale streak read: %+v", info)
	}
}

func TestMemoryStreak(t *testing.T) {
	runStreakSequence(t, newMemChat(), "alice")
}

func TestMemoryChatHistoryAndPurge(t *testing.T) {
	m := newMemChat()
	ctx := context.Background()
	now := time.Now()
	var recs []chatRecord
	for i := 0; i < 7; i++ {
		recs = append(recs, chatRecord{Room: "general", Sender: "alice", Content: "m" + string(rune('0'+i)), At: now})
	}
	recs = append(recs, chatRecord{Room: "other", Sender: "bob", Content: "elsewhere", At: now})
	if err := m.SaveChat(ctx, recs); err != nil {
		t.Fatal(err)
	}

	page1, _ := m.ChatHistory(ctx, "general", 0, 3)
	if len(page1) != 3 || page1[0].Content != "m4" || page1[2].Content != "m6" {
		t.Fatalf("newest page should be m4..m6 oldest-first, got %+v", page1)
	}
	page2, _ := m.ChatHistory(ctx, "general", page1[0].ID, 3)
	if len(page2) != 3 || page2[0].Content != "m1" || page2[2].Content != "m3" {
		t.Fatalf("second page should be m1..m3, got %+v", page2)
	}
	if other, _ := m.ChatHistory(ctx, "other", 0, 10); len(other) != 1 {
		t.Fatalf("rooms must not leak into each other: %+v", other)
	}

	if n, _ := m.PurgeChat(ctx, now.Add(time.Hour)); n != 8 {
		t.Fatalf("purge removed %d, want 8", n)
	}
	if left, _ := m.ChatHistory(ctx, "general", 0, 10); len(left) != 0 {
		t.Fatalf("history should be empty after purge: %+v", left)
	}
}

func TestPersistChatQueuesAndSkipsEmpty(t *testing.T) {
	for len(chatQueue) > 0 { // other tests may have queued lines
		<-chatQueue
	}
	persistChat("general", "alice", "")
	if len(chatQueue) != 0 {
		t.Fatal("empty messages must not be queued")
	}
	persistChat("general", "alice", "hello")
	if len(chatQueue) != 1 {
		t.Fatal("a chat line should be queued")
	}
	rec := <-chatQueue
	if rec.Room != "general" || rec.Sender != "alice" || rec.Content != "hello" {
		t.Fatalf("unexpected record %+v", rec)
	}
}

func TestDMHistoryIDIsDerivedFromBothUsers(t *testing.T) {
	// The history handler accepts a DM id only if it equals dmRoomID(me, with),
	// so a third person can never produce the id of someone else's DM.
	if dmRoomID("alice", "bob") != dmRoomID("bob", "alice") {
		t.Fatal("DM id must be the same in both directions")
	}
	if dmRoomID("alice", "carol") == dmRoomID("alice", "bob") {
		t.Fatal("different pairs must get different ids")
	}
	if !roomIDRe.MatchString(dmRoomID("alice", "bob")) {
		t.Fatal("DM ids must be valid room ids")
	}
}

// ---- PostgreSQL (needs TEST_DATABASE_URL and migration 5) ---------------------

func TestPGChatAndStreak(t *testing.T) {
	s, _ := pgForTest(t)
	ctx := context.Background()
	name := uniqueName()
	if _, err := s.Create(ctx, name, "", strings.Repeat("h", 60)); err != nil {
		t.Fatal(err)
	}
	room := "itest-" + name

	runStreakSequence(t, s, name)

	err := s.SaveChat(ctx, []chatRecord{
		{Room: room, Sender: name, Content: "one", At: time.Now()},
		{Room: room, Sender: name, Content: "two", At: time.Now()},
		{Room: room, Sender: "itest_nobody", Content: "ghost", At: time.Now()}, // unknown sender: skipped
	})
	if err != nil {
		t.Fatal(err)
	}
	got, err := s.ChatHistory(ctx, room, 0, 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || got[0].Content != "one" || got[1].Content != "two" || got[0].Sender != name {
		t.Fatalf("history: %+v", got)
	}
}
