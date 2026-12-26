package main

// The listening queue and publishing of takes.

import (
	"encoding/json"
	"strings"
)

func (r *studioRoom) maybePublishLocked(it *studioItem) {
	studioStore.mu.Lock()
	defer studioStore.mu.Unlock()
	if len(it.Contributors) == 0 {
		return
	}
	for _, c := range it.Contributors {
		if !it.Consent[c] {
			return
		}
	}
	it.Published = true
}

func (r *studioRoom) queueLocked(m *studioMember, p json.RawMessage, nowMs int64) {
	var v struct {
		Op  string `json:"op"`
		Src string `json:"src"`
		ID  string `json:"id"`
	}
	if !r.isProducer(m) || !m.bMisc.allow() || !decodeStrict(p, &v) {
		return
	}
	switch v.Op {
	case "add":
		if len(r.queue) >= studioMaxQueue {
			r.errLocked(m, "queue_full", "The queue is full.", nil)
			return
		}
		title := ""
		switch {
		case strings.HasPrefix(v.Src, "house:"):
			title = studioHouseTracks[strings.TrimPrefix(v.Src, "house:")]
		case strings.HasPrefix(v.Src, "track:"):
			if it, ok := studioStore.view(strings.TrimPrefix(v.Src, "track:")); ok && it.Room == r.code && it.Kind == "track" && !it.Quarantined {
				title = it.Title
			}
		}
		if title == "" {
			return
		}
		r.qSeq++
		r.queue = append(r.queue, studioQueueItem{ID: "q" + itoa(r.qSeq), Src: v.Src, Title: title, By: m.name})
		if r.playingQ == nil {
			r.advanceQueueLocked(nowMs)
		}
	case "remove":
		for i, q := range r.queue {
			if q.ID == v.ID && (q.By == m.name || m.role == roleHost) {
				r.queue = append(r.queue[:i], r.queue[i+1:]...)
				break
			}
		}
	case "next":
		r.advanceQueueLocked(nowMs)
	case "stop":
		r.playingQ = nil
	default:
		return
	}
	r.syncLocked()
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	var b [20]byte
	i := len(b)
	for n > 0 {
		i--
		b[i] = byte('0' + n%10)
		n /= 10
	}
	return string(b[i:])
}

// advanceQueueLocked starts the next queued track. The queue entry is consumed when it starts.
func (r *studioRoom) advanceQueueLocked(nowMs int64) {
	if len(r.queue) == 0 {
		r.playingQ = nil
		return
	}
	q := r.queue[0]
	r.queue = r.queue[1:]
	length := int64(3 * 60 * 1000) // generated house loops are re-looped for three minutes
	if strings.HasPrefix(q.Src, "track:") {
		if it, ok := studioStore.view(strings.TrimPrefix(q.Src, "track:")); ok {
			length = int64(it.DurMs)
		}
	}
	r.playingQ = &studioPlaying{ID: q.ID, Src: q.Src, Title: q.Title, By: q.By, Since: nowMs, Len: length}
}
