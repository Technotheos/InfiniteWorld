package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"strconv"
	"sync"
	"sync/atomic"
	"time"
)

// ---------------------------------------------------------------------------
// Chat persistence and streaks (storage: store_chat.go, table: migration 5).
//
// Saving never slows a chat down: readPump drops each line into a queue and one
// goroutine writes them in batches. If the database is down the queue fills
// and new lines are dropped (and counted), but live chat keeps working.
// ---------------------------------------------------------------------------

const (
	chatQueueSize    = 4096
	chatFlushEvery   = 500 * time.Millisecond
	chatMaxBatch     = 200
	defaultRetention = 90 // days; override with CHAT_RETENTION_DAYS
)

var (
	chatQueue          = make(chan chatRecord, chatQueueSize)
	chatDropped        atomic.Int64
	chatHistoryLimiter = newRateLimiter(60, time.Minute).named("http.chat_history")

	ChatHistoryHandler = AuthMiddleware(chatHistoryHandler)
	StreakHandler      = AuthMiddleware(streakHandler)
)

// persistChat queues one chat line. Called from readPump after the broadcast.
func persistChat(room, sender, content string) {
	if content == "" {
		return
	}
	select {
	case chatQueue <- chatRecord{Room: room, Sender: sender, Content: content, At: time.Now()}:
	default:
		if n := chatDropped.Add(1); n%100 == 1 {
			log.Printf("chat: save queue full, %d messages not stored so far", n)
		}
	}
}

// runChatWriter batches queued lines into the database until ctx ends, then
// writes whatever is left.
func runChatWriter(ctx context.Context) {
	tick := time.NewTicker(chatFlushEvery)
	defer tick.Stop()
	batch := make([]chatRecord, 0, chatMaxBatch)
	flush := func() {
		if len(batch) == 0 {
			return
		}
		fctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := chatStore().SaveChat(fctx, batch); err != nil {
			log.Printf("chat: saving %d messages failed: %v", len(batch), err)
		}
		batch = batch[:0]
	}
	for {
		select {
		case r := <-chatQueue:
			if batch = append(batch, r); len(batch) >= chatMaxBatch {
				flush()
			}
		case <-tick.C:
			flush()
		case <-ctx.Done():
			for {
				select {
				case r := <-chatQueue:
					if batch = append(batch, r); len(batch) >= chatMaxBatch {
						flush()
					}
				default:
					flush()
					return
				}
			}
		}
	}
}

func chatRetentionDays() int {
	if n, err := strconv.Atoi(os.Getenv("CHAT_RETENTION_DAYS")); err == nil && n >= 1 && n <= 3650 {
		return n
	}
	return defaultRetention
}

// runChatJanitor deletes messages past the retention period, every 6 hours.
func runChatJanitor(ctx context.Context) {
	purge := func() {
		pctx, cancel := context.WithTimeout(ctx, time.Minute)
		defer cancel()
		cutoff := time.Now().AddDate(0, 0, -chatRetentionDays())
		if n, err := chatStore().PurgeChat(pctx, cutoff); err != nil {
			log.Printf("chat: purge: %v", err)
		} else if n > 0 {
			log.Printf("chat: purged %d messages older than %d days", n, chatRetentionDays())
		}
	}
	select {
	case <-time.After(time.Minute): // let the server settle first
	case <-ctx.Done():
		return
	}
	purge()
	t := time.NewTicker(6 * time.Hour)
	defer t.Stop()
	for {
		select {
		case <-t.C:
			purge()
		case <-ctx.Done():
			return
		}
	}
}

// ---- GET /api/chat/history ----------------------------------------------------
//
//	?room_id=general            any room canJoinRoom lets you into
//	?room_id=dm-...&with=bob    a DM; the id must be the one derived from you + bob,
//	                            so you can only ever read your own conversations
//	&before=<id>&limit=<1..100> paging, newest page first, each page oldest-first
func chatHistoryHandler(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodGet) {
		return
	}
	me := UsernameFrom(r)
	if !chatHistoryLimiter.allow(me) {
		writeError(w, http.StatusTooManyRequests, "Slow down a little")
		return
	}
	q := r.URL.Query()
	room := q.Get("room_id")
	if !roomIDRe.MatchString(room) {
		writeError(w, http.StatusBadRequest, "Invalid room_id")
		return
	}
	if isDMRoom(room) {
		// Works after a server restart too: nothing depends on the in-memory DM registry.
		with, ok := cleanName(q.Get("with"))
		if !ok || with == me || dmRoomID(me, with) != room {
			writeError(w, http.StatusForbidden, "Forbidden")
			return
		}
	} else if !canJoinRoom(me, room) {
		writeError(w, http.StatusForbidden, "Forbidden")
		return
	}

	limit := chatHistoryDefault
	if s := q.Get("limit"); s != "" {
		n, err := strconv.Atoi(s)
		if err != nil || n < 1 || n > chatHistoryMax {
			writeError(w, http.StatusBadRequest, "Invalid limit")
			return
		}
		limit = n
	}
	var before int64
	if s := q.Get("before"); s != "" {
		n, err := strconv.ParseInt(s, 10, 64)
		if err != nil || n < 0 {
			writeError(w, http.StatusBadRequest, "Invalid before")
			return
		}
		before = n
	}

	// A DM id comes from the two names, and a freed name can be registered by
	// someone else. So only show messages written while BOTH people already held
	// their current names.
	var since time.Time
	if isDMRoom(room) {
		for _, name := range []string{me, q.Get("with")} {
			name, _ = cleanName(name)
			p, err := userStore().Profile(r.Context(), name)
			if errors.Is(err, ErrUserNotFound) {
				writeJSON(w, http.StatusOK, map[string]any{"messages": []ChatMessage{}, "has_more": false})
				return
			}
			if err != nil {
				log.Printf("chat history: %v", err)
				writeError(w, http.StatusServiceUnavailable, "Service temporarily unavailable")
				return
			}
			for _, t := range []time.Time{p.CreatedAt, p.UsernameChangedAt} {
				if t.After(since) {
					since = t
				}
			}
		}
	}

	msgs, err := chatStore().ChatHistory(r.Context(), room, before, limit)
	if err == nil {
		kept := msgs[:0]
		for _, m := range msgs {
			if !m.At.Before(since) {
				kept = append(kept, m)
			}
		}
		msgs = kept
	}
	if err != nil {
		log.Printf("chat history: %v", err)
		writeError(w, http.StatusServiceUnavailable, "Service temporarily unavailable")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"messages": msgs, "has_more": len(msgs) == limit})
}

// ---- streaks -------------------------------------------------------------------

var streakSeen = struct {
	sync.Mutex
	day   time.Time
	users map[string]struct{}
}{users: map[string]struct{}{}}

// streakDoneToday is a cheap in-memory check, so a chatty user costs one
// database write per day, not one per message.
func streakDoneToday(username string) bool {
	today := streakDay(time.Now())
	streakSeen.Lock()
	defer streakSeen.Unlock()
	if !streakSeen.day.Equal(today) {
		streakSeen.day, streakSeen.users = today, map[string]struct{}{}
	}
	_, ok := streakSeen.users[username]
	return ok
}

// touchStreak counts today as an active day for username (+XP the first time).
// Errors are logged, never shown: a streak must not break login or chat.
func touchStreak(username string) {
	if streakDoneToday(username) {
		return
	}
	today := streakDay(time.Now())
	ctx, cancel := context.WithTimeout(context.Background(), dbTimeout)
	defer cancel()
	if _, err := streakStore().TouchStreak(ctx, username, today); err != nil {
		log.Printf("streak: %v", err)
		return
	}
	streakSeen.Lock()
	if streakSeen.day.Equal(today) {
		streakSeen.users[username] = struct{}{}
	}
	streakSeen.Unlock()
}

// GET /api/me/streak
func streakHandler(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodGet) {
		return
	}
	info, err := streakStore().StreakOf(r.Context(), UsernameFrom(r), streakDay(time.Now()))
	if err != nil {
		socialFail(w, "streak", err)
		return
	}
	writeJSON(w, http.StatusOK, info)
}
