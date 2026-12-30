package main

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"time"
)

// ---------------------------------------------------------------------------
// Links that open rooms: how a room code or an invitation is protected.
//
//	POST /api/invites          kind=game|studio code=CODE   -> {token, expires_in}   (members only)
//	POST /api/invites/redeem   token=TOKEN                  -> {kind, code}          (spends the token)
//
// A room code and an invite token are credentials, so:
//   - they are random and long (codes: 10 symbols = 50 bits; tokens: 24 bytes = 192 bits);
//   - guessing is rate-limited (codeGuard) per address AND per account;
//   - they expire (private game codes stop admitting NEW people after privateCodeTTL; invites after inviteTTL);
//   - an invite works exactly once, and only its SHA-256 is kept in memory, so a heap dump or a log line
//     cannot be turned back into a working link;
//   - a link never grants access by itself: every join is authorised again on the server
//     (login, account state, room privacy, bans, capacity), see GameHub.HandleWS and studioRoom.mayJoinLocked.
// ---------------------------------------------------------------------------

const (
	codeLenPublic  = 5  // public rooms are listed anyway, so their code is a name, not a secret
	codeLenPrivate = 10 // 32^10 = 2^50
	inviteTTL      = 15 * time.Minute
	privateCodeTTL = 30 * time.Minute // how long a private game room's code admits people who were not invited
	inviteMaxLive  = 20               // unspent invites per room
	inviteMaxTotal = 5000
)

var (
	inviteTokenRe = regexp.MustCompile(`^[A-Za-z0-9_-]{22,64}$`)

	// Wrong guesses (unknown or unusable code or token). 20 misses in 10 minutes locks that address, or
	// that account, out of guessing for 10 more. A person who mistypes a code a few times never notices it.
	codeGuard = newFailGuard(20, 10*time.Minute, 10*time.Minute)

	inviteMintLimiter   = newRateLimiter(30, time.Hour).named("http.invite_create")
	inviteRedeemLimiter = newRateLimiter(30, time.Minute).named("http.invite_redeem")
	invites             = &inviteStore{m: map[string]*invite{}}
)

// ---- failed-guess guard -----------------------------------------------------------------------

type failEntry struct {
	n     int
	first time.Time
	until time.Time
}

// failGuard counts failures per key and blocks a key that fails too often.
type failGuard struct {
	mu      sync.Mutex
	max     int
	window  time.Duration
	lockFor time.Duration
	m       map[string]*failEntry
}

func newFailGuard(max int, window, lockFor time.Duration) *failGuard {
	return &failGuard{max: max, window: window, lockFor: lockFor, m: map[string]*failEntry{}}
}

func (g *failGuard) blocked(key string) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	e := g.m[key]
	return e != nil && time.Now().Before(e.until)
}

func (g *failGuard) fail(key string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	now := time.Now()
	if len(g.m) > 10000 { // bound memory
		for k, e := range g.m {
			if now.Sub(e.first) > g.window && !now.Before(e.until) {
				delete(g.m, k)
			}
		}
	}
	e := g.m[key]
	if e == nil || (now.Sub(e.first) > g.window && !now.Before(e.until)) {
		e = &failEntry{first: now}
		g.m[key] = e
	}
	e.n++
	if e.n >= g.max {
		e.until = now.Add(g.lockFor)
		e.n = 0
		e.first = now
	}
}

// guessBlocked reports whether this address or this account has been guessing too much.
func guessBlocked(r *http.Request, user string) bool {
	return codeGuard.blocked("ip:"+limitKey(clientIP(r))) || (user != "" && codeGuard.blocked("u:"+user))
}

// guessFailed records one wrong guess against the address and the account.
func guessFailed(r *http.Request, user string) {
	codeGuard.fail("ip:" + limitKey(clientIP(r)))
	if user != "" {
		codeGuard.fail("u:" + user)
	}
}

// ---- private game room access -------------------------------------------------------------------

// roomAccess is who may enter a PRIVATE game room. It has its own lock because the room's own state is
// owned by one goroutine and the WebSocket handler must ask before it ever reaches that goroutine.
type roomAccess struct {
	mu      sync.Mutex
	creator string
	allowed map[string]bool
}

func (r *GameRoom) grantLocked(name string) {
	if r.access.allowed == nil {
		r.access.allowed = map[string]bool{}
	}
	if len(r.access.allowed) < 4*maxRoomSeats {
		r.access.allowed[name] = true
	}
}

// grant lets a person (re)enter: the creator, an invitee, or someone already admitted who reconnects.
func (r *GameRoom) grant(name string) {
	r.access.mu.Lock()
	r.grantLocked(name)
	r.access.mu.Unlock()
}

func (r *GameRoom) setCreator(name string) {
	r.access.mu.Lock()
	r.access.creator = name
	r.grantLocked(name)
	r.access.mu.Unlock()
}

func (r *GameRoom) creatorName() string {
	r.access.mu.Lock()
	defer r.access.mu.Unlock()
	return r.access.creator
}

// mayEnter is the privacy rule for a join. A public room is open. A private room admits people it has
// already let in (the creator, invitees, players reconnecting) and, until privateCodeTTL after it was
// made, anyone who knows its code. After that, the code alone is not enough.
func (r *GameRoom) mayEnter(name string, now time.Time) bool {
	if r.public {
		return true
	}
	r.access.mu.Lock()
	defer r.access.mu.Unlock()
	if r.access.allowed[name] {
		return true
	}
	return now.Before(r.created.Add(privateCodeTTL))
}

// maxRoomSeats bounds the allow-list; it is far above any real map's MaxPlayers plus spectators.
const maxRoomSeats = 64

// grantInvite lets an invited person into a studio the way the host's own invitation does.
func (r *studioRoom) grantInvite(name string, now time.Time) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.closed || r.banned[name] || len(r.invited) >= 2*studioMaxInvites {
		return false
	}
	r.invited[name] = now
	return true
}

// ---- invite tokens ----------------------------------------------------------------------------------

type invite struct {
	kind    string // "game" | "studio"
	code    string
	creator string
	expires time.Time
}

type inviteStore struct {
	mu sync.Mutex
	m  map[string]*invite // hex(sha256(token)) -> invite
}

func hashInviteToken(t string) string {
	s := sha256.Sum256([]byte(t))
	return hex.EncodeToString(s[:])
}

func newInviteToken() string {
	b := make([]byte, 24)
	_, _ = rand.Read(b)
	return base64.RawURLEncoding.EncodeToString(b) // 32 characters
}

func (s *inviteStore) sweepLocked(now time.Time) {
	for k, v := range s.m {
		if now.After(v.expires) {
			delete(s.m, k)
		}
	}
}

// mint stores a new invite and returns its token (shown once, never stored).
func (s *inviteStore) mint(kind, code, creator string, now time.Time) (string, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.sweepLocked(now)
	live := 0
	for _, v := range s.m {
		if v.kind == kind && v.code == code {
			live++
		}
	}
	if live >= inviteMaxLive || len(s.m) >= inviteMaxTotal {
		return "", false
	}
	tok := newInviteToken()
	s.m[hashInviteToken(tok)] = &invite{kind: kind, code: code, creator: creator, expires: now.Add(inviteTTL)}
	return tok, true
}

// consume spends a token. It is atomic: of two requests that arrive together with the same token, exactly
// one gets the invite. Unknown, expired and already-spent tokens are indistinguishable to the caller.
func (s *inviteStore) consume(token string, now time.Time) (invite, bool) {
	h := hashInviteToken(token)
	s.mu.Lock()
	defer s.mu.Unlock()
	v, ok := s.m[h]
	if !ok {
		return invite{}, false
	}
	delete(s.m, h) // gone whatever happens next: an invite is never reusable
	if now.After(v.expires) {
		return invite{}, false
	}
	return *v, true
}

// ---- HTTP -----------------------------------------------------------------------------------------------

type linkHub struct {
	games   *GameHub
	studios *studioHub
}

func (l *linkHub) Register(mux *http.ServeMux) {
	mux.HandleFunc("/api/invites", AuthMiddleware(l.handleMint))
	mux.HandleFunc("/api/invites/redeem", AuthMiddleware(l.handleRedeem))
}

const msgBadInvite = "This invitation is not valid any more."

func (l *linkHub) handleMint(w http.ResponseWriter, r *http.Request) {
	if !postOnly(w, r) {
		return
	}
	me := UsernameFrom(r)
	if !inviteMintLimiter.allow(me) {
		w.Header().Set("Retry-After", "600")
		writeError(w, http.StatusTooManyRequests, "You have made a lot of invitations. Try again a little later.")
		return
	}
	kind := strings.TrimSpace(r.PostFormValue("kind"))
	code := strings.ToUpper(strings.TrimSpace(r.PostFormValue("code")))
	if !roomCodeRe.MatchString(code) {
		writeError(w, http.StatusBadRequest, "That is not a room code.")
		return
	}
	switch kind {
	case "game":
		room := l.games.get(code)
		if room == nil {
			writeError(w, http.StatusNotFound, "That room is closed.")
			return
		}
		if room.public {
			writeError(w, http.StatusBadRequest, "A public room is shared with its link; it needs no invitation.")
			return
		}
		if room.creatorName() != me {
			writeError(w, http.StatusForbidden, "Only the person who made this room can invite people to it.")
			return
		}
	case "studio":
		room := l.studios.room(code)
		if room == nil || !room.isMember(me) {
			writeError(w, http.StatusNotFound, "That studio is closed.") // the same answer for "no such studio" and "not yours"
			return
		}
	default:
		writeError(w, http.StatusBadRequest, "Unknown kind of invitation.")
		return
	}
	tok, ok := invites.mint(kind, code, me, time.Now())
	if !ok {
		writeError(w, http.StatusTooManyRequests, "There are already a lot of open invitations for this room.")
		return
	}
	auditOK(r, "invite.create", kind, nil) // never the room code or the token
	writeJSON(w, http.StatusCreated, map[string]any{"token": tok, "expires_in": int(inviteTTL.Seconds())})
}

func (l *linkHub) handleRedeem(w http.ResponseWriter, r *http.Request) {
	if !postOnly(w, r) {
		return
	}
	me := UsernameFrom(r)
	if guessBlocked(r, me) {
		w.Header().Set("Retry-After", "600")
		writeError(w, http.StatusTooManyRequests, "Too many attempts. Wait a few minutes and try again.")
		return
	}
	if !inviteRedeemLimiter.allow(me) {
		writeError(w, http.StatusTooManyRequests, "Slow down a little.")
		return
	}
	token := strings.TrimSpace(r.PostFormValue("token"))
	if !inviteTokenRe.MatchString(token) {
		guessFailed(r, me)
		writeError(w, http.StatusNotFound, msgBadInvite)
		return
	}
	inv, ok := invites.consume(token, time.Now())
	if !ok {
		guessFailed(r, me)
		writeError(w, http.StatusNotFound, msgBadInvite)
		return
	}
	// The token only says "the host wanted this person to come". Whether they may is decided now, by the room.
	switch inv.kind {
	case "game":
		room := l.games.get(inv.code)
		if room == nil {
			writeError(w, http.StatusNotFound, msgBadInvite)
			return
		}
		room.grant(me)
	case "studio":
		room := l.studios.room(inv.code)
		if room == nil || !room.grantInvite(me, time.Now()) {
			writeError(w, http.StatusForbidden, "You can't join this studio.")
			return
		}
	default:
		writeError(w, http.StatusNotFound, msgBadInvite)
		return
	}
	auditOK(r, "invite.redeem", inv.kind, map[string]any{"from": inv.creator})
	writeJSON(w, http.StatusOK, map[string]string{"kind": inv.kind, "code": inv.code})
}
