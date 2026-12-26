package main

import (
	"context"
	"sync"
	"time"
)

// ---------------------------------------------------------------------------
// Persistent chat history and daily streaks.
//
// Same pattern as store_social.go: two small interfaces, implemented by
// pgStore with SQL and by an in-memory version for tests and
// ALLOW_MEMORY_STORE=1. Days are UTC calendar days (see streakDay).
// ---------------------------------------------------------------------------

const (
	streakDailyXP      = 10 // XP for the first activity of each day
	chatHistoryDefault = 50
	chatHistoryMax     = 100
)

// ChatMessage is one stored chat line, as the history API returns it.
type ChatMessage struct {
	ID      int64     `json:"id"`
	Sender  string    `json:"sender"`
	Content string    `json:"content"`
	At      time.Time `json:"at"`
}

type chatRecord struct {
	Room, Sender, Content string
	At                    time.Time
}

// StreakInfo is what /api/me/streak returns.
type StreakInfo struct {
	Streak      int  `json:"streak"` // 0 once a whole day has been missed
	Best        int  `json:"best"`
	XP          int  `json:"xp"`
	ActiveToday bool `json:"active_today"`
}

type ChatStore interface {
	// SaveChat stores a batch; senders that no longer exist are skipped.
	SaveChat(ctx context.Context, recs []chatRecord) error
	// ChatHistory returns up to limit messages of a room, oldest first. With
	// beforeID > 0 only messages older than that id are considered (paging).
	ChatHistory(ctx context.Context, room string, beforeID int64, limit int) ([]ChatMessage, error)
	// PurgeChat deletes messages older than the cutoff and returns how many.
	PurgeChat(ctx context.Context, olderThan time.Time) (int64, error)
}

type StreakStore interface {
	// TouchStreak records activity on `today`. Safe to call many times a day.
	TouchStreak(ctx context.Context, username string, today time.Time) (StreakInfo, error)
	StreakOf(ctx context.Context, username string, today time.Time) (StreakInfo, error)
}

func chatStore() ChatStore {
	if s, ok := store.(*pgStore); ok {
		return s
	}
	return memoryChat
}

func streakStore() StreakStore {
	if s, ok := store.(*pgStore); ok {
		return s
	}
	return memoryChat
}

// streakDay is the UTC calendar day of t, at midnight.
func streakDay(t time.Time) time.Time {
	y, m, d := t.UTC().Date()
	return time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
}

// nextStreak is the streak rule. The SQL in TouchStreak must match it:
// same day = unchanged, the day after = +1, anything else = starts again at 1.
func nextStreak(prev int, last *time.Time, today time.Time) (streak int, firstToday bool) {
	switch {
	case last != nil && !last.Before(today):
		return prev, false
	case last != nil && last.Equal(today.AddDate(0, 0, -1)):
		return prev + 1, true
	default:
		return 1, true
	}
}

// ===========================================================================
// PostgreSQL
// ===========================================================================

func (s *pgStore) SaveChat(ctx context.Context, recs []chatRecord) error {
	if len(recs) == 0 {
		return nil
	}
	rooms := make([]string, len(recs))
	senders := make([]string, len(recs))
	bodies := make([]string, len(recs))
	times := make([]time.Time, len(recs))
	for i, r := range recs {
		rooms[i], senders[i], bodies[i], times[i] = r.Room, r.Sender, r.Content, r.At
	}
	ctx, cancel := context.WithTimeout(ctx, 2*dbTimeout)
	defer cancel()
	_, err := s.pool.Exec(ctx,
		`INSERT INTO chat_messages (room_id, sender_id, content, created_at)
		 SELECT t.rm, u.id, t.body, t.ts
		   FROM unnest($1::text[], $2::text[], $3::text[], $4::timestamptz[]) WITH ORDINALITY AS t(rm, snd, body, ts, ord)
		   JOIN users u ON u.username = t.snd
		  ORDER BY t.ord`, // the join may reorder rows, and ids must follow the order the messages were sent in
		rooms, senders, bodies, times)
	return err
}

func (s *pgStore) ChatHistory(ctx context.Context, room string, beforeID int64, limit int) ([]ChatMessage, error) {
	ctx, cancel := context.WithTimeout(ctx, dbTimeout)
	defer cancel()
	rows, err := s.pool.Query(ctx,
		`SELECT m.id, u.username, m.content, m.created_at
		   FROM chat_messages m
		   JOIN users u ON u.id = m.sender_id
		  WHERE m.room_id = $1 AND ($2::bigint = 0 OR m.id < $2::bigint)
		  ORDER BY m.id DESC
		  LIMIT $3`, room, beforeID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ChatMessage{}
	for rows.Next() {
		var m ChatMessage
		if err := rows.Scan(&m.ID, &m.Sender, &m.Content, &m.At); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for i, j := 0, len(out)-1; i < j; i, j = i+1, j-1 { // newest-first -> oldest-first
		out[i], out[j] = out[j], out[i]
	}
	return out, nil
}

func (s *pgStore) PurgeChat(ctx context.Context, olderThan time.Time) (int64, error) {
	const chunk = 5000 // small deletes, so the table is never locked for long
	var total int64
	for {
		tag, err := s.pool.Exec(ctx,
			`DELETE FROM chat_messages
			  WHERE id IN (SELECT id FROM chat_messages WHERE created_at < $1 ORDER BY id LIMIT 5000)`,
			olderThan)
		if err != nil {
			return total, err
		}
		n := tag.RowsAffected()
		total += n
		if n < chunk || ctx.Err() != nil {
			return total, ctx.Err()
		}
	}
}

func (s *pgStore) TouchStreak(ctx context.Context, username string, today time.Time) (StreakInfo, error) {
	ctx, cancel := context.WithTimeout(ctx, dbTimeout)
	defer cancel()
	// One atomic statement: the row lock makes two requests (or two server
	// instances) racing on the same user count the day once.
	info := StreakInfo{ActiveToday: true}
	err := s.pool.QueryRow(ctx,
		`UPDATE users SET
		     streak = CASE WHEN last_active_day >= $2::date     THEN streak
		                   WHEN last_active_day  = $2::date - 1 THEN streak + 1
		                   ELSE 1 END,
		     best_streak = GREATEST(best_streak,
		                   CASE WHEN last_active_day >= $2::date     THEN streak
		                        WHEN last_active_day  = $2::date - 1 THEN streak + 1
		                        ELSE 1 END),
		     xp = xp + CASE WHEN last_active_day >= $2::date THEN 0 ELSE $3::int END,
		     last_active_day = GREATEST(last_active_day, $2::date)
		 WHERE username = $1 AND disabled_at IS NULL
		 RETURNING streak, best_streak, xp`,
		username, today, streakDailyXP).Scan(&info.Streak, &info.Best, &info.XP)
	if isNoRows(err) {
		return StreakInfo{}, ErrUserNotFound
	}
	return info, err
}

func (s *pgStore) StreakOf(ctx context.Context, username string, today time.Time) (StreakInfo, error) {
	ctx, cancel := context.WithTimeout(ctx, dbTimeout)
	defer cancel()
	var info StreakInfo
	var last *time.Time
	err := s.pool.QueryRow(ctx,
		`SELECT CASE WHEN last_active_day >= $2::date - 1 THEN streak ELSE 0 END,
		        best_streak, xp, last_active_day
		   FROM users WHERE username = $1 AND disabled_at IS NULL`,
		username, today).Scan(&info.Streak, &info.Best, &info.XP, &last)
	if isNoRows(err) {
		return StreakInfo{}, ErrUserNotFound
	}
	info.ActiveToday = last != nil && !last.Before(today)
	return info, err
}

// ===========================================================================
// In memory (tests, ALLOW_MEMORY_STORE=1)
// ===========================================================================

const memChatCap = 5000

type memStreak struct {
	streak, best, xp int
	last             time.Time
	has              bool
}

type memMsg struct {
	room string
	ChatMessage
}

type memChatStore struct {
	mu      sync.Mutex
	msgs    []memMsg
	next    int64
	streaks map[string]*memStreak
}

var memoryChat = newMemChat()

func newMemChat() *memChatStore {
	return &memChatStore{streaks: map[string]*memStreak{}}
}

func (m *memChatStore) SaveChat(_ context.Context, recs []chatRecord) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, r := range recs {
		m.next++
		m.msgs = append(m.msgs, memMsg{room: r.Room, ChatMessage: ChatMessage{ID: m.next, Sender: r.Sender, Content: r.Content, At: r.At}})
	}
	if over := len(m.msgs) - memChatCap; over > 0 {
		m.msgs = append([]memMsg(nil), m.msgs[over:]...)
	}
	return nil
}

func (m *memChatStore) ChatHistory(_ context.Context, room string, beforeID int64, limit int) ([]ChatMessage, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := []ChatMessage{}
	for i := len(m.msgs) - 1; i >= 0 && len(out) < limit; i-- {
		x := m.msgs[i]
		if x.room == room && (beforeID == 0 || x.ID < beforeID) {
			out = append(out, x.ChatMessage)
		}
	}
	for i, j := 0, len(out)-1; i < j; i, j = i+1, j-1 {
		out[i], out[j] = out[j], out[i]
	}
	return out, nil
}

func (m *memChatStore) PurgeChat(_ context.Context, olderThan time.Time) (int64, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	kept := m.msgs[:0]
	var n int64
	for _, x := range m.msgs {
		if x.At.Before(olderThan) {
			n++
			continue
		}
		kept = append(kept, x)
	}
	m.msgs = kept
	return n, nil
}

func (m *memChatStore) TouchStreak(_ context.Context, username string, today time.Time) (StreakInfo, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	st := m.streaks[username]
	if st == nil {
		st = &memStreak{}
		m.streaks[username] = st
	}
	var last *time.Time
	if st.has {
		last = &st.last
	}
	n, first := nextStreak(st.streak, last, today)
	st.streak = n
	if n > st.best {
		st.best = n
	}
	if first {
		st.xp += streakDailyXP
	}
	if !st.has || today.After(st.last) {
		st.last, st.has = today, true
	}
	return StreakInfo{Streak: st.streak, Best: st.best, XP: st.xp, ActiveToday: true}, nil
}

func (m *memChatStore) StreakOf(_ context.Context, username string, today time.Time) (StreakInfo, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	st := m.streaks[username]
	if st == nil {
		return StreakInfo{}, nil
	}
	info := StreakInfo{Best: st.best, XP: st.xp, ActiveToday: st.has && !st.last.Before(today)}
	if st.has && !st.last.Before(today.AddDate(0, 0, -1)) {
		info.Streak = st.streak
	}
	return info, nil
}
