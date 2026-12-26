package main

// The studio WebSocket connection.

import (
	"context"
	"encoding/json"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

// ---- WebSocket ----------------------------------------------------------------

type studioClient struct {
	conn   *websocket.Conn
	name   string
	room   *studioRoom
	send   chan []byte
	done   chan struct{}
	once   sync.Once
	expiry *time.Timer
	drop   sync.Once // count a slow client once (telemetry.go)
}

func (c *studioClient) close() {
	c.once.Do(func() {
		close(c.done)
		if c.conn != nil {
			c.conn.Close()
		}
	})
}

func (c *studioClient) closeAfter(d time.Duration) { time.AfterFunc(d, c.close) }

func (c *studioClient) push(data []byte) {
	select {
	case c.send <- data:
	default:
		dropped("studio", c.done, &c.drop)
		go c.close() // cannot keep up: drop it, never stall the room
	}
}

func (c *studioClient) readPump() {
	defer func() {
		if c.expiry != nil {
			c.expiry.Stop()
		}
		c.room.leave(c)
		c.close()
	}()
	c.conn.SetReadLimit(studioMaxFrame)
	c.conn.SetReadDeadline(time.Now().Add(pongWait))
	c.conn.SetPongHandler(func(string) error { return c.conn.SetReadDeadline(time.Now().Add(pongWait)) })
	limiter := newBucket(studioConnRate, studioConnBurst).named("ws.studio")
	rtcLimiter := newBucket(rtcMsgRate, rtcMsgBurst).named("ws.studio_rtc")
	for {
		_, raw, err := c.conn.ReadMessage()
		if err != nil {
			return
		}
		if !limiter.allow() {
			c.conn.WriteControl(websocket.CloseMessage,
				websocket.FormatCloseMessage(websocket.ClosePolicyViolation, "rate limit exceeded"), time.Now().Add(writeWait))
			return
		}
		var msg ClientMsg
		if json.Unmarshal(raw, &msg) != nil || msg.Type == "" || len(msg.Type) > 16 {
			continue
		}
		if msg.Type == "rtc" && !rtcLimiter.allow() {
			continue
		}
		if msg.Type == "reauth" {
			var tok string
			if json.Unmarshal(msg.Payload, &tok) == nil {
				if exp, ok := renewSocketAuth(tok, c.name); ok {
					if c.expiry != nil {
						c.expiry.Reset(time.Until(exp))
					}
					continue
				}
			}
			c.conn.WriteControl(websocket.CloseMessage,
				websocket.FormatCloseMessage(websocket.ClosePolicyViolation, "token expired"), time.Now().Add(writeWait))
			return
		}
		c.room.handle(c, msg)
	}
}

func (c *studioClient) writePump() {
	ticker := time.NewTicker(pingPeriod)
	defer func() {
		ticker.Stop()
		c.close()
	}()
	for {
		select {
		case msg := <-c.send:
			c.conn.SetWriteDeadline(time.Now().Add(writeWait))
			if err := c.conn.WriteMessage(websocket.TextMessage, msg); err != nil {
				return
			}
		case <-ticker.C:
			c.conn.SetWriteDeadline(time.Now().Add(writeWait))
			if err := c.conn.WriteMessage(websocket.PingMessage, nil); err != nil {
				return
			}
		case <-c.done:
			return
		}
	}
}

// HandleWS: GET /ws/studio?room=ABCDE with subprotocols ["bearer", <room ticket>].
// The ticket (not the login token) is what opens the socket: it is room-scoped, single-use and
// lives 45 seconds. The Origin header is checked by the shared upgrader.
func (h *studioHub) HandleWS(w http.ResponseWriter, r *http.Request) {
	if !wsLimiter.allow(clientIP(r)) {
		w.Header().Set("Retry-After", "60")
		http.Error(w, "Too many requests", http.StatusTooManyRequests)
		return
	}
	code := strings.ToUpper(r.URL.Query().Get("room"))
	if !roomCodeRe.MatchString(code) {
		http.Error(w, "Invalid room code", http.StatusBadRequest)
		return
	}
	tk, ok := parseTicket(extractToken(r))
	if !ok || tk.Room != code {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	h.mu.Lock()
	_, used := h.nonces[tk.Nonce]
	if !used {
		h.nonces[tk.Nonce] = time.Now().Add(2 * studioTicketTTL)
	}
	h.mu.Unlock()
	if used {
		http.Error(w, "Unauthorized", http.StatusUnauthorized) // a ticket opens one socket, once
		return
	}
	room := h.room(code)
	if room == nil {
		http.Error(w, "Studio not found", http.StatusNotFound)
		return
	}
	if err := room.check(r.Context(), tk.User); err != nil {
		http.Error(w, err.Error(), http.StatusForbidden)
		return
	}
	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		log.Printf("studio upgrade error: %v", err)
		return
	}
	c := &studioClient{conn: conn, name: tk.User, room: room, send: make(chan []byte, sendBufferSize), done: make(chan struct{})}
	if err := room.join(c, friendOfFn(context.Background(), room.hostName(), tk.User)); err != nil {
		conn.WriteControl(websocket.CloseMessage,
			websocket.FormatCloseMessage(websocket.ClosePolicyViolation, err.Error()), time.Now().Add(writeWait))
		conn.Close()
		return
	}
	// The socket may not outlive the login that opened it; the client renews it with "reauth".
	if d := time.Until(tk.JWTExp); d > 0 {
		c.expiry = time.AfterFunc(d, func() {
			conn.WriteControl(websocket.CloseMessage,
				websocket.FormatCloseMessage(websocket.ClosePolicyViolation, "token expired"), time.Now().Add(writeWait))
			c.close()
		})
	}
	go c.writePump()
	go c.readPump()
}

func (r *studioRoom) hostName() string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.host
}

// canTransmit says whether this person may upload this kind of file to this room right now.
// A take is only accepted from someone who started a recording themselves (the "rec" message),
// so nobody's audio can be submitted on their behalf.
func (r *studioRoom) canTransmit(name, kind string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	m := r.members[name]
	if r.closed || m == nil || m.client == nil || !r.isProducer(m) || m.muted {
		return false
	}
	if kind == "take" {
		return m.rec == "recording" || m.rec == "ready"
	}
	return kind == "track"
}
