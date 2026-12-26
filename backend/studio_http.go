package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"regexp"
	"sync"
	"time"
)

// ---------------------------------------------------------------------------
// Starship Studio: HTTP and WebSocket surface.
//
//	POST /api/studio/rooms        private=0|1            -> {code}
//	POST /api/studio/quick                               -> {code}   (a public studio with space, or a new one)
//	POST /api/studio/join         code                   -> {ticket} (room rules are checked HERE and again on connect)
//	GET  /api/studio/ice                                 -> ephemeral TURN credentials
//	GET  /api/studio/invites                             -> [{from, code}] (private studios that invited you)
//	POST /api/studio/upload       multipart: room kind title declare file
//	GET  /api/studio/media-url?id=                       -> {url} signed for 60 s
//	GET  /api/studio/media/<id>?u&e&s                    -> audio bytes (signature AND membership checked)
//	POST /api/studio/report       id reason detail
//	GET  /api/studio/published                           -> tracks every contributor agreed to publish
//	GET  /ws/studio?room=CODE     subprotocols ["bearer", <ticket>]
//	GET  /api/admin/studio/reports        (users.disable)
//	POST /api/admin/studio/takedown  id   (users.disable)
// ---------------------------------------------------------------------------

const (
	studioMaxRooms     = 100
	studioConnRate     = 40.0
	studioConnBurst    = 80.0
	studioReportQuorum = 3 // distinct reporters that hide an item until a moderator looks
	studioMaxReports   = 500
)

var (
	studioNameRe = regexp.MustCompile(`^[a-z0-9_.-]{1,32}$`)
	studioIDRe   = regexp.MustCompile(`^[0-9a-f]{32}$`)

	studioUploadLimiter = newRateLimiter(12, time.Hour).named("http.studio_upload") // uploads per user per hour
	studioReportLimiter = newRateLimiter(20, time.Hour).named("http.studio_report")
	studioJoinLimiter   = newRateLimiter(40, time.Minute).named("http.studio_join")
)

type studioReport struct {
	ID       int       `json:"id"`
	Item     string    `json:"item"`
	Room     string    `json:"room"`
	Owner    string    `json:"owner"`
	Reporter string    `json:"reporter"`
	Reason   string    `json:"reason"`
	Detail   string    `json:"detail"`
	At       time.Time `json:"at"`
}

type studioHub struct {
	mu      sync.Mutex
	rooms   map[string]*studioRoom
	nonces  map[string]time.Time
	reports []studioReport
	repSeq  int
	saveDir string // where sessions are saved; "" = not saved
}

// studioHubInst lets the presence counter ask how many producers are on air.
var studioHubInst *studioHub

func NewStudioHub() *studioHub {
	h := &studioHub{rooms: map[string]*studioRoom{}, nonces: map[string]time.Time{}}
	studioHubInst = h
	return h
}

func (h *studioHub) Register(mux *http.ServeMux) error {
	if err := initStudioStorage(); err != nil {
		return fmt.Errorf("studio storage: %w", err)
	}
	if err := h.enablePersistence(); err != nil {
		return fmt.Errorf("studio sessions: %w", err)
	}
	onRename = append(onRename, h.renameUser)
	initStudioTools()
	mux.HandleFunc("/api/studio/mine", AuthMiddleware(h.handleMine))
	mux.HandleFunc("/api/studio/forget", AuthMiddleware(h.handleForgetSaved))
	mux.HandleFunc("/api/studio/rooms", AuthMiddleware(h.handleCreate))
	mux.HandleFunc("/api/studio/quick", AuthMiddleware(h.handleQuick))
	mux.HandleFunc("/api/studio/join", AuthMiddleware(h.handleJoin))
	mux.HandleFunc("/api/studio/ice", AuthMiddleware(h.handleICE))
	mux.HandleFunc("/api/studio/invites", AuthMiddleware(h.handleInvites))
	mux.HandleFunc("/api/studio/upload", AuthMiddlewareLimit(studioMaxUploadBytes+(1<<20), h.handleUpload))
	mux.HandleFunc("/api/studio/media-url", AuthMiddleware(h.handleMediaURL))
	mux.HandleFunc("/api/studio/media/", h.handleMedia)
	mux.HandleFunc("/api/studio/report", AuthMiddleware(h.handleReport))
	mux.HandleFunc("/api/studio/published", AuthMiddleware(h.handlePublished))
	mux.HandleFunc("/ws/studio", h.HandleWS)
	mux.HandleFunc("/api/admin/studio/reports", adminRoute(http.MethodGet, PermUsersDisable, h.adminReports))
	mux.HandleFunc("/api/admin/studio/takedown", adminRoute(http.MethodPost, PermUsersDisable, h.adminTakedown))
	return nil
}

// run ticks every room and sweeps stored audio. Stops with the server.
func (h *studioHub) run(ctx context.Context) {
	t := time.NewTicker(studioTick)
	defer t.Stop()
	last := time.Now()
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-t.C:
			h.mu.Lock()
			rooms := make([]*studioRoom, 0, len(h.rooms))
			for _, r := range h.rooms {
				rooms = append(rooms, r)
			}
			h.mu.Unlock()
			for _, r := range rooms {
				r.tick(now)
			}
			h.saveAll()
			if now.Sub(last) > 5*time.Minute {
				last = now
				h.expireSaved(now)
				studioStore.sweep(now)
				h.mu.Lock()
				for n, exp := range h.nonces {
					if now.After(exp) {
						delete(h.nonces, n)
					}
				}
				h.mu.Unlock()
			}
		}
	}
}

// room finds a studio, waking a saved one if it is asleep.
func (h *studioHub) room(code string) *studioRoom {
	h.mu.Lock()
	defer h.mu.Unlock()
	if r := h.rooms[code]; r != nil && !r.asleep.Load() {
		return r
	}
	delete(h.rooms, code)
	return h.wakeLocked(code)
}

func (h *studioHub) newRoomLocked(host string, private bool) (*studioRoom, error) {
	if len(h.rooms) >= studioMaxRooms {
		return nil, errors.New("the studio dock is full right now; try again soon")
	}
	if h.saveDir != "" && h.ownedCount(host) >= studioMaxSaved {
		return nil, fmt.Errorf("you have %d saved studios; delete one first", studioMaxSaved)
	}
	code := randomCodeN(codeLenPrivate)
	for h.rooms[code] != nil || h.isSaved(code) {
		code = randomCodeN(codeLenPrivate)
	}
	r := newStudioRoom(code, h, host, private)
	if h.saveDir != "" {
		r.owner = host
	}
	h.rooms[code] = r
	log.Printf("[STUDIO ROOM] %s private=%v", code, private)
	return r, nil
}

// liveCounts is "producers on air" for the doorway. Private studios are not counted: the
// number must never reveal that a closed session exists.
func (h *studioHub) liveCounts() map[string]int {
	h.mu.Lock()
	defer h.mu.Unlock()
	n := 0
	for _, r := range h.rooms {
		if !r.quiet.Load() {
			n += int(r.producers.Load())
		}
	}
	if n == 0 {
		return map[string]int{}
	}
	return map[string]int{"studio": n}
}
